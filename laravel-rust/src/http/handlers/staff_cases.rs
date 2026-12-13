//! The staff cases inbox (Django's `staff/cases.py` over `StaffCaseService`): every
//! notice, chat report and email, staff only. Anyone who is not staff gets a 404, as if
//! the pages were not there. Deciding closes the case's open notices as the admin does:
//! the reporter hears the outcome and the person affected gets a statement of reasons.

use crate::write;
use std::collections::HashMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::handlers::staff_thread::{self, Post};
use crate::http::panel::Choice;
use crate::http::shell::{set_title, shell};
use crate::moderation_mail::{self, Statement, reference};
use crate::stamp::Stamp;

const PAGE_SIZE: i64 = 20;
const REPLY_MAX_LENGTH: usize = 10_000;
const DECISION_TEXT_MAX_LENGTH: usize = 5000;
const LEGAL_PROVISION_MAX_LENGTH: usize = 255;
const DECISIONS: [&str; 5] = [
    "no_action",
    "warning",
    "content_removed",
    "account_suspended",
    "account_removed",
];
const GROUNDS: [&str; 9] = [
    "terms_false_data",
    "terms_multiple_accounts",
    "terms_fake_signups",
    "terms_disruption",
    "terms_misuse",
    "terms_others_rights",
    "terms_unlawful_content",
    "terms_unauthorised_access",
    "illegal_content",
];
const DEFAULT_DECISION: &str = "content_removed";
const DEFAULT_GROUND: &str = "terms_unlawful_content";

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
    // When it opened, as "YYYY-MM-DD HH:MM" in UTC.
    created: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseEmailRow {
    outgoing: bool,
    address: String,
    name: String,
    subject: String,
    body: String,
    attachments: usize,
    sent_by_name: String,
    created: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseNotice {
    url: String,
    explanation: String,
    reporter_name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseChatReport {
    room_id: String,
    body: String,
    author_name: String,
    reporter_name: String,
    reason: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseVerdict {
    decision: String,
    ground: String,
    decided_by_name: String,
    decision_text: String,
}

/// What the decision form holds: the choices made so far and what was refused.
#[derive(Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DecisionEcho {
    decision: String,
    ground: String,
    legal_provision: String,
    suspended_until: String,
    decision_text: String,
    affected_account: String,
    errors: HashMap<String, String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseDetail {
    id: i64,
    reference: String,
    status: CaseStatus,
    kind: CaseKind,
    title: String,
    child_safety: bool,
    created: String,
    // Whom a reply goes to, by name or address.
    reply_to: Option<String>,
    assignee_id: Option<i64>,
    staff: Vec<Choice>,
    emails: Vec<CaseEmailRow>,
    notices: Vec<CaseNotice>,
    chat_reports: Vec<CaseChatReport>,
    verdict: Option<CaseVerdict>,
    decidable: bool,
    decisions: Vec<Choice>,
    grounds: Vec<Choice>,
    form: DecisionEcho,
    // The statement of reasons the person affected would get; empty for no action.
    statement: String,
    reply_error: Option<String>,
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

#[derive(db::FromRow)]
struct EmailRow {
    direction: String,
    address: String,
    name: String,
    subject: String,
    body: String,
    attachments: String,
    sent_by_name: Option<String>,
    created_at: Stamp,
}

#[derive(db::FromRow)]
struct NoticeRow {
    id: i64,
    url: String,
    explanation: String,
    reporter_name: String,
    reporter_email: String,
    language: String,
    status: String,
    decision: String,
    ground: String,
    decision_text: String,
}

#[derive(db::FromRow)]
struct ReportRow {
    room_id: String,
    body: String,
    author_name: String,
    reporter_name: String,
    reporter_email: String,
    reason: String,
    status: String,
    decision: String,
    ground: String,
    decision_text: String,
}

#[derive(db::FromRow)]
struct PersonRow {
    address: String,
    name: String,
}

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

fn kind_of(row: &CaseRow) -> CaseKind {
    match row.kind.as_str() {
        "notice" => CaseKind::Notice,
        "chat_report" => CaseKind::ChatReport,
        "statement" => CaseKind::Statement,
        _ => CaseKind::Email,
    }
}

fn minutes(stored: &str) -> String {
    stored.chars().take(16).collect()
}

/// Django's `DECISION_LABELS`, each in its own `t` call so the catalog script finds it.
fn decision_label(locale: Locale, value: &str) -> String {
    match value {
        "no_action" => locale.t("No action"),
        "warning" => locale.t("Warning"),
        "content_removed" => locale.t("Remove content"),
        "account_suspended" => locale.t("Suspend account"),
        "account_removed" => locale.t("Remove account"),
        _ => String::new(),
    }
}

/// Django's `GROUND_LABELS`.
fn ground_label(locale: Locale, value: &str) -> String {
    match value {
        "terms_false_data" => locale.t("Terms § 4.1 point 1: false information"),
        "terms_multiple_accounts" => locale.t("Terms § 4.1 point 2: more than one account"),
        "terms_fake_signups" => locale.t("Terms § 4.1 point 3: enrolling with no intention to attend"),
        "terms_disruption" => locale.t("Terms § 4.1 point 4: disrupting the service"),
        "terms_misuse" => locale.t("Terms § 4.1 point 5: using the service against its purpose"),
        "terms_others_rights" => locale.t("Terms § 4.1 point 6: violating other users' rights"),
        "terms_unlawful_content" => locale.t("Terms § 4.1 point 7: unlawful or indecent content"),
        "terms_unauthorised_access" => locale.t("Terms § 4.1 point 8: reaching other users' data without permission"),
        "illegal_content" => locale.t("Illegal content"),
        _ => String::new(),
    }
}

fn choices(locale: Locale, values: &[&str], label: fn(Locale, &str) -> String) -> Vec<Choice> {
    values
        .iter()
        .map(|value| Choice {
            value: (*value).to_owned(),
            label: label(locale, value),
        })
        .collect()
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

fn inbox_row(row: CaseRow) -> InboxCase {
    InboxCase {
        kind: kind_of(&row),
        reference: reference(row.id),
        id: row.id,
        title: row.title,
        child_safety: row.child_safety,
        assignee_name: row.assignee_name.unwrap_or_default(),
        created: minutes(&row.created_at),
    }
}

async fn notices_of(case_id: i64) -> laravel::Result<Vec<NoticeRow>> {
    db::query!(
        "SELECT id, url, explanation, reporter_name, reporter_email, language, status, decision, ground,
                decision_text
           FROM content_notice WHERE case_id = {case_id} ORDER BY id"
    )
    .select_as()
    .await
}

async fn reports_of(case_id: i64) -> laravel::Result<Vec<ReportRow>> {
    db::query!(
        "SELECT r.room_id AS room_id, r.body AS body, COALESCE(NULLIF(r.author_name, ''), au.name, '') AS author_name,
                ru.name AS reporter_name, ru.email AS reporter_email, r.reason AS reason, r.status AS status,
                r.decision AS decision, r.ground AS ground, r.decision_text AS decision_text
           FROM parley_report r JOIN \"user\" ru ON ru.id = r.reporter_id
           LEFT JOIN \"user\" au ON au.id = r.reported_user_id
          WHERE r.case_id = {case_id} ORDER BY r.id"
    )
    .select_as()
    .await
}

/// Django's `reply_target`: the last of the case's own people who wrote in, else the
/// first of them. Anyone can put "[Z-n]" in a subject; a reply never goes to them.
async fn reply_target(
    case: &CaseRow,
    notices: &[NoticeRow],
    reports: &[ReportRow],
) -> laravel::Result<Option<PersonRow>> {
    let case_id = case.id;
    let senders: Vec<PersonRow> = db::query!(
        "SELECT address, name FROM case_email WHERE case_id = {case_id} AND direction = 'in'
          ORDER BY created_at DESC, id DESC"
    )
    .select_as()
    .await?;
    let statements: Vec<PersonRow> = db::query!(
        "SELECT u.email AS address, u.name AS name FROM statement_of_reasons s JOIN \"user\" u ON u.id = s.user_id
          WHERE s.case_id = {case_id}"
    )
    .select_as()
    .await?;
    let opener = matches!(kind_of(case), CaseKind::Email)
        .then(|| senders.last())
        .flatten()
        .map(|person| (person.address.clone(), person.name.clone()));
    let mut people: Vec<(String, String)> = Vec::new();
    let candidates = opener
        .into_iter()
        .chain(
            notices
                .iter()
                .map(|notice| (notice.reporter_email.clone(), notice.reporter_name.clone())),
        )
        .chain(
            reports
                .iter()
                .map(|report| (report.reporter_email.clone(), report.reporter_name.clone())),
        )
        .chain(statements.into_iter().map(|person| (person.address, person.name)));
    for (address, name) in candidates {
        if !address.is_empty() && !people.iter().any(|(known, _)| *known == address) {
            people.push((address, name));
        }
    }
    let own = |address: &str| {
        people
            .iter()
            .any(|(known, _)| known.to_lowercase() == address.to_lowercase())
    };
    if let Some(sender) = senders.into_iter().find(|sender| own(&sender.address)) {
        return Ok(Some(sender));
    }
    Ok(people
        .into_iter()
        .next()
        .map(|(address, name)| PersonRow { address, name }))
}

fn verdict(locale: Locale, case: &CaseRow, notices: &[NoticeRow], reports: &[ReportRow]) -> Option<CaseVerdict> {
    let decided = notices
        .iter()
        .filter(|notice| notice.status != "open")
        .map(|notice| (&notice.decision, &notice.ground, &notice.decision_text))
        .chain(
            reports
                .iter()
                .filter(|report| report.status != "open")
                .map(|report| (&report.decision, &report.ground, &report.decision_text)),
        )
        .next()?;
    Some(CaseVerdict {
        decision: decision_label(locale, decided.0),
        ground: ground_label(locale, decided.1),
        decided_by_name: case.decided_by_name.clone().unwrap_or_default(),
        decision_text: decided.2.clone(),
    })
}

/// The decision form as typed (or its defaults), read from a post or the preview's query.
fn echo_from(values: &HashMap<String, String>) -> DecisionEcho {
    let get = |key: &str| {
        values
            .get(key)
            .map_or_else(String::new, |value| value.trim().to_owned())
    };
    let decision = Some(get("decision"))
        .filter(|value| DECISIONS.contains(&value.as_str()))
        .unwrap_or_else(|| DEFAULT_DECISION.to_owned());
    let ground = if values.contains_key("decision") {
        Some(get("ground"))
            .filter(|value| GROUNDS.contains(&value.as_str()))
            .unwrap_or_default()
    } else {
        DEFAULT_GROUND.to_owned()
    };
    DecisionEcho {
        decision,
        ground,
        legal_provision: get("legal_provision"),
        suspended_until: get("suspended_until"),
        decision_text: get("decision_text"),
        affected_account: get("affected_account"),
        errors: HashMap::new(),
    }
}

/// Django's `verdict_text`: none for no action, else the statement with the text so far.
fn preview(context: &Context, form: &DecisionEcho) -> String {
    if form.decision == "no_action" || form.ground.is_empty() {
        return String::new();
    }
    moderation_mail::statement_body(context.locale, &statement_of(context, form))
}

fn statement_of<'a>(context: &'a Context, form: &'a DecisionEcho) -> Statement<'a> {
    Statement {
        decision: &form.decision,
        ground: &form.ground,
        legal_provision: &form.legal_provision,
        suspended_until: (!form.suspended_until.is_empty()).then(|| form.suspended_until.clone()),
        facts: &form.decision_text,
        root_domain: &context.root_sphere.domain,
    }
}

async fn staff_choices() -> laravel::Result<Vec<Choice>> {
    let staff: Vec<StaffRow> =
        db::query!("SELECT id, name FROM \"user\" WHERE is_staff = TRUE AND is_active = TRUE ORDER BY name, id")
            .select_as()
            .await?;
    Ok(staff
        .into_iter()
        .map(|member| Choice {
            value: member.id.to_string(),
            label: member.name,
        })
        .collect())
}

async fn thread_of(case_id: i64) -> laravel::Result<Vec<CaseEmailRow>> {
    let emails: Vec<EmailRow> = db::query!(
        "SELECT e.direction AS direction, e.address AS address, e.name AS name, e.subject AS subject,
                e.body AS body, CAST(e.attachments AS TEXT) AS attachments, u.name AS sent_by_name, e.created_at AS created_at
           FROM case_email e LEFT JOIN \"user\" u ON u.id = e.sent_by_id
          WHERE e.case_id = {case_id} ORDER BY e.created_at, e.id"
    )
    .select_as()
    .await?;
    Ok(emails
        .into_iter()
        .map(|email| CaseEmailRow {
            outgoing: email.direction == "out",
            attachments: serde_json::from_str::<Vec<String>>(&email.attachments).map_or(0, |names| names.len()),
            address: email.address,
            name: email.name,
            subject: email.subject,
            body: email.body,
            sent_by_name: email.sent_by_name.unwrap_or_default(),
            created: minutes(&email.created_at),
        })
        .collect())
}

async fn detail(
    context: &Context,
    case_id: i64,
    form: DecisionEcho,
    reply_error: Option<String>,
) -> laravel::Result<CaseDetail> {
    let locale = context.locale;
    let case = read_case(case_id).await?;
    let notices = notices_of(case_id).await?;
    let reports = reports_of(case_id).await?;
    let reply_to = reply_target(&case, &notices, &reports).await?;
    let decidable =
        notices.iter().any(|notice| notice.status == "open") || reports.iter().any(|report| report.status == "open");
    let statement = preview(context, &form);
    Ok(CaseDetail {
        id: case.id,
        reference: reference(case.id),
        status: CaseStatus::parse(&case.status),
        kind: kind_of(&case),
        title: case.title.clone(),
        child_safety: case.child_safety,
        created: minutes(&case.created_at),
        reply_to: reply_to.map(|person| {
            if person.name.is_empty() {
                person.address
            } else {
                person.name
            }
        }),
        assignee_id: case.assignee_id,
        staff: staff_choices().await?,
        emails: thread_of(case_id).await?,
        verdict: verdict(locale, &case, &notices, &reports),
        notices: notices
            .into_iter()
            .map(|notice| CaseNotice {
                url: notice.url,
                explanation: notice.explanation,
                reporter_name: notice.reporter_name,
            })
            .collect(),
        chat_reports: reports
            .into_iter()
            .map(|report| CaseChatReport {
                room_id: report.room_id,
                body: report.body,
                author_name: report.author_name,
                reporter_name: report.reporter_name,
                reason: report.reason,
            })
            .collect(),
        decidable,
        decisions: choices(locale, &DECISIONS, decision_label),
        grounds: choices(locale, &GROUNDS, ground_label),
        form,
        statement,
        reply_error,
    })
}

#[laravel::query]
pub(crate) struct InboxQuery {
    status: Option<String>,
    page: Option<i64>,
}

async fn render(
    context: &Context,
    status: CaseStatus,
    page: i64,
    detail: Option<CaseDetail>,
) -> laravel::Result<Response> {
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
    let pages = total.saturating_add(PAGE_SIZE - 1) / PAGE_SIZE;
    let page = page.clamp(1, pages.max(1));
    let offset = page.saturating_sub(1).saturating_mul(PAGE_SIZE);
    let wanted = status.as_str();
    let rows: Vec<CaseRow> = db::default_connection()?
        .query(case_select!(
            "WHERE c.status = $1 ORDER BY child_safety DESC, c.created_at DESC, c.id DESC LIMIT $2 OFFSET $3"
        ))
        .bind(wanted)
        .bind(PAGE_SIZE)
        .bind(offset)
        .select_as()
        .await?;
    let cases: Vec<InboxCase> = rows.into_iter().map(inbox_row).collect();
    let faq = crate::markdown::to_html(
        &std::fs::read_to_string("../src/ludamus/content/moderation-faq.md").unwrap_or_default(),
    );
    let title = context.locale.t("Cases");
    match &detail {
        Some(case) => set_title(context, &format!("{} · {title}", case.reference), false),
        None => set_title(context, &title, false),
    }
    let parley_room = match &detail {
        Some(case) => heading(case.id)
            .await?
            .0
            .map_or_else(String::new, |thread_id| format!("conversation:{thread_id}")),
        None => String::new(),
    };
    let shell = shell(context).await?;
    Ok(inertia::render(
        "Staff/Cases",
        props! { shell, tabs, status, cases, page, pages, faq, detail, parleyRoom => parley_room },
    )
    .into_response())
}

pub(crate) async fn index(Query(query): Query<InboxQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    staff_member(&context).await?;
    let status = CaseStatus::parse(query.status.as_deref().unwrap_or_default());
    render(&context, status, query.page.unwrap_or(1), None).await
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
    let status = detail.status;
    render(&context, status, 1, Some(detail)).await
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
        return render(&context, status, 1, Some(detail)).await;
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
    tracing::info!(case = %reference(case_id), "staff case answered by email");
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
    tracing::info!(case = %reference(case_id), assignee, "staff case assigned");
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
    tracing::info!(case = %reference(case_id), "staff case closed");
    inertia::flash("success", context.locale.t("Case closed."))?;
    Ok(to_case(case_id))
}

/// Django's `DecisionForm` with `_decision_record` and `_check_terms`: the field errors
/// first, then the reason a whole decision does not hold together.
fn check(locale: Locale, form: &mut DecisionEcho) {
    let required = locale.t("This field is required.");
    if form.decision_text.is_empty() {
        form.errors.insert("decision_text".to_owned(), required);
    } else if form.decision_text.chars().count() > DECISION_TEXT_MAX_LENGTH {
        form.errors.insert(
            "decision_text".to_owned(),
            locale.t("Ensure this value has at most 5000 characters."),
        );
    }
    if form.legal_provision.chars().count() > LEGAL_PROVISION_MAX_LENGTH {
        form.errors.insert(
            "legal_provision".to_owned(),
            locale.t("Ensure this value has at most 255 characters."),
        );
    }
    if !form.suspended_until.is_empty() && form.suspended_until.parse::<laravel::time::civil::Date>().is_err() {
        form.errors
            .insert("suspended_until".to_owned(), locale.t("Enter a valid date."));
    }
    if !form.errors.is_empty() {
        return;
    }
    let reason = if form.decision != "no_action" && form.ground.is_empty() {
        Some("An actioned report names the action taken and its ground.")
    } else if form.decision != "no_action" && form.ground == "illegal_content" && form.legal_provision.is_empty() {
        Some("Name the provision of law the content breaks.")
    } else if form.decision == "account_suspended" && form.suspended_until.is_empty() {
        Some("Say until when the account is suspended.")
    } else {
        None
    };
    if let Some(reason) = reason {
        form.errors.insert(
            "__all__".to_owned(),
            locale
                .t("This decision is incomplete: %(reason)s")
                .replace("%(reason)s", reason),
        );
    }
}

/// Django's `find_account`: exactly one account by username, email or slug.
async fn find_account(identifier: &str) -> laravel::Result<Option<i64>> {
    #[derive(db::FromRow)]
    struct Found {
        id: i64,
    }
    let found: Vec<Found> = db::query!(
        "SELECT id FROM \"user\" WHERE username = {identifier} OR LOWER(email) = LOWER({identifier}) OR slug = {identifier}
          LIMIT 2"
    )
    .select_as()
    .await?;
    Ok(match found.as_slice() {
        [only] => Some(only.id),
        _ => None,
    })
}

#[derive(db::FromRow)]
struct AccountRow {
    email: String,
    language: String,
}

/// What a decision writes onto each notice it settles; "no action" clears the rest.
struct Ruling {
    rejected: bool,
    status: &'static str,
    decision: String,
    ground: String,
    provision: String,
    until: Option<laravel::time::civil::Date>,
    text: String,
    // The account a statement of reasons goes to; "no action" explains nothing.
    explained: Option<i64>,
    now: Stamp,
}

impl Ruling {
    fn of(form: &DecisionEcho, affected: Option<i64>, now: Stamp) -> Self {
        let rejected = form.decision == "no_action";
        let kept = |value: &String| if rejected { String::new() } else { value.clone() };
        Self {
            rejected,
            status: if rejected { "rejected" } else { "actioned" },
            decision: if rejected {
                "no_action".to_owned()
            } else {
                form.decision.clone()
            },
            ground: kept(&form.ground),
            provision: kept(&form.legal_provision),
            until: if rejected {
                None
            } else {
                form.suspended_until.parse().ok()
            },
            text: form.decision_text.clone(),
            explained: affected.filter(|_| !rejected),
            now,
        }
    }
}

/// A case's chat report still open, with whom its decision reaches.
#[derive(db::FromRow, Clone)]
struct OpenReport {
    id: i64,
    room_id: String,
    message_id: i64,
    reported_user_id: Option<i64>,
    reporter_email: String,
    reporter_language: String,
}

async fn open_reports(case_id: i64) -> laravel::Result<Vec<OpenReport>> {
    db::query!(
        "SELECT r.id, r.room_id, r.message_id, r.reported_user_id, ru.email AS reporter_email,
                ru.language AS reporter_language
           FROM parley_report r JOIN \"user\" ru ON ru.id = r.reporter_id
          WHERE r.case_id = {case_id} AND r.status = 'open' ORDER BY r.id"
    )
    .select_as()
    .await
}

/// Django's `ParleyService.delete_reported`: each reported message deleted for everyone, as
/// staff, and its reports resolved. Called with no transaction open; the count is of the
/// messages whose room did not answer, which stay reported.
async fn delete_reported(reports: &[OpenReport], now: laravel::time::Timestamp) -> laravel::Result<usize> {
    let mut messages: Vec<(&str, i64)> = reports
        .iter()
        .map(|report| (report.room_id.as_str(), report.message_id))
        .collect();
    messages.sort_unstable();
    messages.dedup();
    let mut failed = 0_usize;
    let resolved_at = crate::http::context::stored(now);
    for (room_id, message_id) in messages {
        if !crate::parley_push::moderate(room_id, message_id, now).await? {
            tracing::error!(room_id, message_id, "parley staff deletion failed");
            failed = failed.saturating_add(1);
            continue;
        }
        db::query!(
            "UPDATE parley_report SET resolved_at = {resolved_at}
              WHERE room_id = {room_id} AND message_id = {message_id} AND resolved_at IS NULL"
        )
        .update()
        .await?;
        tracing::info!(room_id, message_id, "parley message deleted by staff");
    }
    Ok(failed)
}

/// What a decision settled.
#[derive(Default)]
struct Decided {
    notices: Vec<i64>,
    reports: Vec<i64>,
}

impl Decided {
    const fn is_empty(&self) -> bool {
        self.notices.is_empty() && self.reports.is_empty()
    }
}

/// Settles the still-open notices and chat reports, files the statement of reasons and closes
/// the case.
async fn record(
    case_id: i64,
    staff_id: i64,
    (notice_ids, report_ids): (&[i64], &[i64]),
    ruling: &Ruling,
) -> laravel::Result<Decided> {
    let status = ruling.status;
    let (decision, ground, provision, until) = (&ruling.decision, &ruling.ground, &ruling.provision, &ruling.until);
    let (text, now) = (&ruling.text, &ruling.now);
    write::transaction(async |tx| {
        let mut decided = Decided::default();
        for id in notice_ids {
            let changed = db::query!(
                tx,
                "UPDATE content_notice SET status = {status}, decision = {decision}, ground = {ground},
                        legal_provision = {provision}, suspended_until = {until}, decision_text = {text},
                        resolved_at = {now}
                  WHERE id = {id} AND status = 'open'"
            )
            .update()
            .await?;
            if changed > 0 {
                decided.notices.push(*id);
            }
        }
        for id in report_ids {
            let changed = db::query!(
                tx,
                "UPDATE parley_report SET status = {status}, decision = {decision}, ground = {ground},
                        legal_provision = {provision}, suspended_until = {until}, decision_text = {text},
                        resolved_at = {now}
                  WHERE id = {id} AND status = 'open'"
            )
            .update()
            .await?;
            if changed > 0 {
                decided.reports.push(*id);
            }
        }
        if decided.is_empty() {
            return Ok(decided);
        }
        if let Some(user_id) = ruling.explained.filter(|_| !decided.notices.is_empty()) {
            db::query!(
                tx,
                "INSERT INTO statement_of_reasons (decision, ground, legal_provision, suspended_until, facts,
                       from_report, automated, created_at, case_id, user_id)
                 VALUES ({decision}, {ground}, {provision}, {until}, {text}, TRUE, FALSE, {now}, {case_id}, {user_id})"
            )
            .insert()
            .await?;
        }
        db::query!(
            tx,
            "UPDATE moderation_case SET decided_by_id = {staff_id}, status = 'closed' WHERE id = {case_id}"
        )
        .update()
        .await?;
        Ok(decided)
    })
    .await
}

/// Django's `decide_chat_reports` statements: each reported author hears once per message,
/// where content was acted on under a ground.
async fn explain_reported(
    context: &Context,
    case_id: i64,
    reports: &[&OpenReport],
    (ruling, form): (&Ruling, &DecisionEcho),
) -> laravel::Result<()> {
    if ruling.rejected || ruling.ground.is_empty() {
        return Ok(());
    }
    let (decision, ground, provision, until) = (&ruling.decision, &ruling.ground, &ruling.provision, &ruling.until);
    let (text, now) = (&ruling.text, &ruling.now);
    let mut explained: Vec<(i64, &str, i64)> = Vec::new();
    for report in reports {
        let Some(user_id) = report.reported_user_id else {
            continue;
        };
        let key = (user_id, report.room_id.as_str(), report.message_id);
        if explained.contains(&key) {
            continue;
        }
        explained.push(key);
        db::query!(
            "INSERT INTO statement_of_reasons (decision, ground, legal_provision, suspended_until, facts,
                   from_report, automated, created_at, case_id, user_id)
             VALUES ({decision}, {ground}, {provision}, {until}, {text}, TRUE, FALSE, {now}, {case_id}, {user_id})"
        )
        .insert()
        .await?;
        explain(context, case_id, user_id, form).await?;
    }
    Ok(())
}

/// Mails the affected account its statement of reasons.
async fn explain(context: &Context, case_id: i64, user_id: i64, form: &DecisionEcho) -> laravel::Result<()> {
    let account: Option<AccountRow> = db::query!("SELECT email, language FROM \"user\" WHERE id = {user_id}")
        .select_one_as()
        .await?;
    if let Some(account) = account.filter(|account| !account.email.is_empty()) {
        moderation_mail::send_statement(case_id, &account.email, &account.language, &statement_of(context, form))
            .await?;
    } else {
        tracing::warn!(case = %reference(case_id), user_id, "statement of reasons not mailed: no address");
    }
    Ok(())
}

/// Records the decision and queues the mails it owes in one transaction (`record`'s nests):
/// each reporter's outcome, and the affected accounts' statements of reasons.
async fn decide_and_tell(
    context: &Context,
    (case_id, staff): (i64, &StaffRow),
    (notices, reports): (&[NoticeRow], &[OpenReport]),
    ruling: &Ruling,
    form: &DecisionEcho,
) -> laravel::Result<Decided> {
    let notice_ids: Vec<i64> = notices.iter().map(|notice| notice.id).collect();
    let report_ids: Vec<i64> = reports.iter().map(|report| report.id).collect();
    write::transaction(async |_| {
        let decided = record(case_id, staff.id, (&notice_ids, &report_ids), ruling).await?;
        if decided.is_empty() {
            return Ok(decided);
        }
        let decision = Post::Decision {
            staff: &staff.name,
            actioned: !ruling.rejected,
            text: &ruling.text,
        };
        let nonce = laravel::str::uuid().simple().to_string();
        staff_thread::post(case_id, &decision, &nonce, &ruling.now).await?;
        let outcomes = notices
            .iter()
            .filter(|notice| decided.notices.contains(&notice.id))
            .map(|notice| (&notice.reporter_email, &notice.language))
            .chain(
                reports
                    .iter()
                    .filter(|report| decided.reports.contains(&report.id))
                    .map(|report| (&report.reporter_email, &report.reporter_language)),
            );
        for (address, language) in outcomes.filter(|(address, _)| !address.is_empty()) {
            moderation_mail::send_outcome(case_id, address, language, !ruling.rejected, &form.decision_text).await?;
        }
        if let Some(user_id) = ruling.explained.filter(|_| !decided.notices.is_empty()) {
            explain(context, case_id, user_id, form).await?;
        }
        let settled: Vec<&OpenReport> = reports
            .iter()
            .filter(|report| decided.reports.contains(&report.id))
            .collect();
        explain_reported(context, case_id, &settled, (ruling, form)).await?;
        Ok(decided)
    })
    .await
}

pub(crate) async fn decide(Params(case_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let staff = staff_member(&context).await?;
    let locale = context.locale;
    let mut form = echo_from(&crate::http::handlers::crowd::fields(&request)?);
    check(locale, &mut form);
    if !form.errors.is_empty() {
        let detail = detail(&context, case_id, form, None).await?;
        let status = detail.status;
        return render(&context, status, 1, Some(detail)).await;
    }
    read_case(case_id).await?;
    let notices: Vec<NoticeRow> = notices_of(case_id)
        .await?
        .into_iter()
        .filter(|notice| notice.status == "open")
        .collect();
    let reports = open_reports(case_id).await?;
    if notices.is_empty() && reports.is_empty() {
        inertia::flash("error", locale.t("Nothing in this case is waiting for a decision."))?;
        return Ok(to_case(case_id));
    }
    let affected = if form.affected_account.trim().is_empty() {
        None
    } else if notices.is_empty() {
        inertia::flash("error", locale.t("Only a notice names the account it is about."))?;
        return Ok(to_case(case_id));
    } else {
        let Some(user_id) = find_account(&form.affected_account).await? else {
            inertia::flash(
                "error",
                locale.t("No single account matches. Give its username, slug or email."),
            )?;
            return Ok(to_case(case_id));
        };
        if notices.len() > 1 {
            form.errors.insert(
                "__all__".to_owned(),
                locale.t("This decision is incomplete: %(reason)s").replace(
                    "%(reason)s",
                    &locale.t("Name an affected account only when deciding a single notice."),
                ),
            );
            let detail = detail(&context, case_id, form, None).await?;
            let status = detail.status;
            return render(&context, status, 1, Some(detail)).await;
        }
        Some(user_id)
    };
    let ruling = Ruling::of(&form, affected, context.now_stored());
    // NOTE: deleted before the decision commits; a miss leaves it open.
    if !reports.is_empty() && form.decision == "content_removed" && delete_reported(&reports, context.now).await? > 0 {
        inertia::flash(
            "error",
            locale.t("The chat did not answer, so nothing was removed or decided. Try again."),
        )?;
        return Ok(to_case(case_id));
    }
    let decided = decide_and_tell(&context, (case_id, &staff), (&notices, &reports), &ruling, &form).await?;
    if decided.is_empty() {
        inertia::flash("error", locale.t("Nothing in this case is waiting for a decision."))?;
        return Ok(to_case(case_id));
    }
    tracing::info!(
        case = %reference(case_id),
        status = ruling.status,
        decision = %form.decision,
        notices = decided.notices.len(),
        reports = decided.reports.len(),
        "staff case decided"
    );
    inertia::flash("success", locale.t("Decision recorded. The case is closed."))?;
    Ok(to_case(case_id))
}
