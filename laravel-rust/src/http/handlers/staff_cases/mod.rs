//! The staff cases inbox (Django's `staff/cases.py` over `StaffCaseService`): every
//! notice, chat report and email, staff only. Anyone who is not staff gets a 404, as if
//! the pages were not there. Deciding closes the case's open notices as the admin does:
//! the reporter hears the outcome and the person affected gets a statement of reasons.

/// Django's `_cases` annotations: kind, child safety and the shown title, in one query.
macro_rules! case_select {
    ($where:literal) => {
        concat!(
            "SELECT c.id AS id, c.status AS status, c.created_at AS created_at, c.assignee_id AS assignee_id,
                    a.name AS assignee_name, d.name AS decided_by_name,
                    CASE WHEN EXISTS (SELECT 1 FROM content_notice n WHERE n.case_id = c.id) THEN 'notice'
                         WHEN EXISTS (SELECT 1 FROM parley_report r WHERE r.case_id = c.id) THEN 'chat_report'
                         WHEN EXISTS (SELECT 1 FROM statement_of_reasons s WHERE s.case_id = c.id) THEN 'statement'
                         ELSE 'email' END AS kind,
                    (EXISTS (SELECT 1 FROM content_notice n WHERE n.case_id = c.id
                               AND n.category IN ('child_sexual_abuse', 'child_safety'))
                     OR EXISTS (SELECT 1 FROM parley_report r JOIN \"user\" ru ON ru.id = r.reporter_id
                                 LEFT JOIN \"user\" au ON au.id = r.reported_user_id
                                 WHERE r.case_id = c.id AND (ru.age_band = '13_15' OR au.age_band = '13_15'))
                    ) AS child_safety,
                    SUBSTR(COALESCE(
                        (SELECT n.explanation FROM content_notice n WHERE n.case_id = c.id ORDER BY n.id LIMIT 1),
                        (SELECT r.reason FROM parley_report r WHERE r.case_id = c.id ORDER BY r.id LIMIT 1),
                        NULLIF((SELECT e.subject FROM case_email e WHERE e.case_id = c.id AND e.direction = 'in'
                                 ORDER BY e.created_at, e.id LIMIT 1), ''),
                        ''), 1, 200) AS title
               FROM moderation_case c
               LEFT JOIN \"user\" a ON a.id = c.assignee_id
               LEFT JOIN \"user\" d ON d.id = c.decided_by_id ",
            $where
        )
    };
}
mod decide;
mod detail;

use std::collections::HashMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::staff_cases::detail::{detail, echo_from, notices_of, reply_target, reports_of};
use crate::http::handlers::staff_thread::{self, Post};
use crate::http::panel::{pages, query_pairs};
use crate::http::shell::{set_title, shell};
use crate::moderation_mail::{self, reference};
use crate::stamp::Stamp;
use crate::write;

pub(crate) use decide::decide;
pub(crate) use detail::CaseDetail;

const REPLY_MAX_LENGTH: usize = 10_000;

/// Django's `CaseStatus`: the inbox's tabs.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum CaseStatus {
    Open,
    Waiting,
    Closed,
}

impl CaseStatus {
    const ALL: [Self; 3] = [Self::Open, Self::Waiting, Self::Closed];

    const fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Waiting => "waiting",
            Self::Closed => "closed",
        }
    }

    fn parse(value: &str) -> Self {
        Self::ALL
            .into_iter()
            .find(|status| status.as_str() == value)
            .unwrap_or(Self::Open)
    }
}

/// Django's `CaseKind`: where the case came from.
#[derive(Serialize, TS, Clone, Copy)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum CaseKind {
    Notice,
    ChatReport,
    Email,
    Statement,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseTab {
    status: CaseStatus,
    count: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct InboxCase {
    id: i64,
    reference: String,
    kind: CaseKind,
    title: String,
    child_safety: bool,
    assignee_name: String,
    /// When it opened, for `<time datetime>`.
    created_at: String,
    /// Django's `created_at|timesince`.
    age: String,
}

#[derive(db::FromRow)]
struct StaffRow {
    id: i64,
    name: String,
}

#[derive(db::FromRow)]
struct CaseRow {
    id: i64,
    status: String,
    created_at: Stamp,
    assignee_id: Option<i64>,
    assignee_name: Option<String>,
    decided_by_name: Option<String>,
    kind: String,
    child_safety: bool,
    title: String,
}

fn kind_of(row: &CaseRow) -> CaseKind {
    match row.kind.as_str() {
        "notice" => CaseKind::Notice,
        "chat_report" => CaseKind::ChatReport,
        "statement" => CaseKind::Statement,
        _ => CaseKind::Email,
    }
}

/// Django's `|date:'c'` for a `<time datetime>`.
fn iso(stored: &Stamp) -> String {
    stored.timestamp().map_or_default(|at| at.to_string())
}

/// The signed-in staff member, or a 404 for everyone else.
async fn staff_member(context: &Context) -> laravel::Result<StaffRow> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Err(laravel::abort(404));
    };
    let user_id = viewer.id;
    let found: Option<StaffRow> =
        db::query!("SELECT id, name FROM \"user\" WHERE id = {user_id} AND is_staff = TRUE AND is_active = TRUE")
            .select_one_as()
            .await?;
    found.ok_or_else(|| laravel::abort(404))
}

async fn read_case(case_id: i64) -> laravel::Result<CaseRow> {
    let row: Option<CaseRow> = db::default_connection()?
        .query(case_select!("WHERE c.id = $1"))
        .bind(case_id)
        .select_one_as()
        .await?;
    row.ok_or_else(|| laravel::abort(404))
}

/// What a case's thread is opened with: its thread, if it has one, its kind and its title.
///
/// # Errors
///
/// Returns the database's error, or a 404 for a case that does not exist.
pub(crate) async fn heading(case_id: i64) -> laravel::Result<(Option<i64>, String, String)> {
    let case = read_case(case_id).await?;
    let thread: Option<(Option<i64>,)> = db::query!("SELECT thread_id FROM moderation_case WHERE id = {case_id}")
        .select_one_as()
        .await?;
    Ok((thread.and_then(|(thread_id,)| thread_id), case.kind, case.title))
}

fn inbox_row(context: &Context, row: CaseRow) -> InboxCase {
    let created = row.created_at.timestamp();
    InboxCase {
        kind: kind_of(&row),
        reference: reference(row.id),
        id: row.id,
        title: row.title,
        child_safety: row.child_safety,
        assignee_name: row.assignee_name.unwrap_or_default(),
        created_at: created.map_or_default(|at| at.to_string()),
        age: created.map_or_default(|at| crate::dates::timesince(context.locale, at, context.now)),
    }
}

#[laravel::query]
pub(crate) struct InboxQuery {
    status: Option<String>,
}

fn case_title(context: &Context, detail: Option<&CaseDetail>) {
    let title = context.locale.t("Cases");
    match detail {
        Some(case) => set_title(context, &format!("{} · {title}", case.reference), true),
        None => set_title(context, &title, true),
    }
}

async fn render(context: &Context, status: CaseStatus, detail: Option<CaseDetail>) -> laravel::Result<Response> {
    let counts: Vec<(String, i64)> = {
        #[derive(db::FromRow)]
        struct Count {
            status: String,
            count: i64,
        }
        let rows: Vec<Count> = db::query!("SELECT status, COUNT(*) AS count FROM moderation_case GROUP BY status")
            .select_as()
            .await?;
        rows.into_iter().map(|row| (row.status, row.count)).collect()
    };
    let tabs: Vec<CaseTab> = CaseStatus::ALL
        .into_iter()
        .map(|tab| CaseTab {
            status: tab,
            count: counts
                .iter()
                .find(|(key, _)| key == tab.as_str())
                .map_or(0, |(_, count)| *count),
        })
        .collect();
    let total = tabs.iter().find(|tab| tab.status == status).map_or(0, |tab| tab.count);
    // Django's `windowed_pagination_context`: this request's `page` and `page_size`.
    let pages = pages(&query_pairs(context.query.as_deref()), total);
    let wanted = status.as_str();
    let rows: Vec<CaseRow> = db::default_connection()?
        .query(case_select!(
            "WHERE c.status = $1 ORDER BY child_safety DESC, c.created_at DESC, c.id DESC LIMIT $2 OFFSET $3"
        ))
        .bind(wanted)
        .bind(pages.per_page())
        .bind(pages.offset())
        .select_as()
        .await?;
    let cases: Vec<InboxCase> = rows.into_iter().map(|row| inbox_row(context, row)).collect();
    let faq = crate::markdown::to_html(
        &std::fs::read_to_string("../src/ludamus/content/moderation-faq.md").unwrap_or_default(),
    );
    case_title(context, detail.as_ref());
    let parley_room = match &detail {
        Some(case) => heading(case.id)
            .await?
            .0
            .map_or_else(String::new, |thread_id| format!("conversation:{thread_id}")),
        None => String::new(),
    };
    let shell = shell(context).await?;
    let full_path = context.full_path();
    Ok(inertia::render(
        "Staff/Cases",
        props! { shell, tabs, status, cases, pages, fullPath => full_path, faq, detail, parleyRoom => parley_room },
    )
    .into_response())
}

pub(crate) async fn index(Query(query): Query<InboxQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    staff_member(&context).await?;
    let status = CaseStatus::parse(query.status.as_deref().unwrap_or_default());
    render(&context, status, None).await
}

/// The decision form's choices so far, which the statement preview reads.
#[laravel::query]
pub(crate) struct PreviewQuery {
    decision: Option<String>,
    ground: Option<String>,
    legal_provision: Option<String>,
    suspended_until: Option<String>,
    decision_text: Option<String>,
    affected_account: Option<String>,
}

pub(crate) async fn show(
    Params(case_id): Params<i64>,
    Query(query): Query<PreviewQuery>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    staff_member(&context).await?;
    if heading(case_id).await?.0.is_none() {
        let now = context.now_stored();
        write::transaction(async |_| staff_thread::thread_of(case_id, &now).await.map(drop)).await?;
    }
    let values: HashMap<String, String> = [
        ("decision", query.decision),
        ("ground", query.ground),
        ("legal_provision", query.legal_provision),
        ("suspended_until", query.suspended_until),
        ("decision_text", query.decision_text),
        ("affected_account", query.affected_account),
    ]
    .into_iter()
    .filter_map(|(key, value)| value.map(|value| (key.to_owned(), value)))
    .collect();
    let form = echo_from(&values);
    let detail = detail(&context, case_id, form, None).await?;
    // The decision preview asks for just the current case on every edit.
    if request.header("x-inertia") == Some("true")
        && request.header("x-inertia-partial-component") == Some("Staff/Cases")
        && request.header("x-inertia-partial-data") == Some("detail")
    {
        case_title(&context, Some(&detail));
        return Ok(inertia::render("Staff/Cases", props! { detail }).into_response());
    }
    render(&context, detail.status, Some(detail)).await
}

fn to_case(case_id: i64) -> Response {
    Redirect::to(format!("/staff/cases/{case_id}/")).into_response()
}

pub(crate) async fn reply(Params(case_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let staff = staff_member(&context).await?;
    let values = crate::http::handlers::crowd::fields(&request)?;
    let body = values
        .get("body")
        .map_or_else(String::new, |body| body.trim().to_owned());
    if body.is_empty() || body.chars().count() > REPLY_MAX_LENGTH {
        let message = if body.is_empty() {
            context.locale.t("This field is required.")
        } else {
            context.locale.t("Write the reply first.")
        };
        let detail = detail(&context, case_id, echo_from(&HashMap::new()), Some(message)).await?;
        let status = detail.status;
        return render(&context, status, Some(detail)).await;
    }
    let case = read_case(case_id).await?;
    let notices = notices_of(case_id).await?;
    let reports = reports_of(case_id).await?;
    let Some(to) = reply_target(&case, &notices, &reports).await? else {
        inertia::flash(
            "error",
            context
                .locale
                .t("Nobody outside the team wrote in this case. Talk it over in its thread."),
        )?;
        return Ok(to_case(case_id));
    };
    let nonce = laravel::str::uuid().simple().to_string();
    let subject = moderation_mail::reply_subject(case_id);
    let now = context.now_stored();
    let staff_id = staff.id;
    write::transaction(async |tx| {
        db::query!(
            tx,
            "INSERT INTO case_email (direction, message_id, address, name, subject, body, attachments,
                   created_at, case_id, sent_by_id)
             VALUES ('out', {nonce}, {to.address}, {to.name}, {subject}, {body}, '[]', {now}, {case_id}, {staff_id})"
        )
        .insert()
        .await?;
        db::query!(tx, "UPDATE moderation_case SET status = 'waiting' WHERE id = {case_id}")
            .update()
            .await?;
        moderation_mail::send_reply(case_id, &to.address, subject.clone(), body.clone()).await?;
        let replied = Post::Replied {
            staff: &staff.name,
            address: &to.address,
        };
        staff_thread::post(case_id, &replied, &format!("reply-{nonce}"), &now).await
    })
    .await?;
    crate::note!(case = %reference(case_id), "staff case answered by email");
    inertia::flash("success", context.locale.t("Reply sent."))?;
    Ok(to_case(case_id))
}

pub(crate) async fn assign(Params(case_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    staff_member(&context).await?;
    read_case(case_id).await?;
    let values = crate::http::handlers::crowd::fields(&request)?;
    let picked = values
        .get("assignee")
        .map_or_else(String::new, |value| value.trim().to_owned());
    let assignee = if picked.is_empty() {
        None
    } else {
        let Ok(user_id) = picked.parse::<i64>() else {
            inertia::flash("error", context.locale.t("Pick someone on staff."))?;
            return Ok(to_case(case_id));
        };
        let staff =
            db::query!("SELECT COUNT(*) FROM \"user\" WHERE id = {user_id} AND is_staff = TRUE AND is_active = TRUE")
                .scalar::<i64>()
                .await?
                .unwrap_or(0);
        if staff == 0 {
            inertia::flash("error", context.locale.t("Pick someone on staff."))?;
            return Ok(to_case(case_id));
        }
        Some(user_id)
    };
    db::query!("UPDATE moderation_case SET assignee_id = {assignee} WHERE id = {case_id}")
        .update()
        .await?;
    crate::note!(case = %reference(case_id), assignee, "staff case assigned");
    inertia::flash("success", context.locale.t("Case assigned."))?;
    Ok(to_case(case_id))
}

pub(crate) async fn close(Params(case_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    staff_member(&context).await?;
    read_case(case_id).await?;
    let open = db::query!(
        "SELECT (SELECT COUNT(*) FROM content_notice WHERE case_id = {case_id} AND status = 'open')
              + (SELECT COUNT(*) FROM parley_report WHERE case_id = {case_id} AND status = 'open')"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    if open > 0 {
        inertia::flash(
            "error",
            context.locale.t("Decide the case's reports before closing it."),
        )?;
        return Ok(to_case(case_id));
    }
    db::query!("UPDATE moderation_case SET status = 'closed' WHERE id = {case_id}")
        .update()
        .await?;
    crate::note!(case = %reference(case_id), "staff case closed");
    inertia::flash("success", context.locale.t("Case closed."))?;
    Ok(to_case(case_id))
}
