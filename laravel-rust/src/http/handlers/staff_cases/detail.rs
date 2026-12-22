//! One case as staff read it: its mails, notices, reports and the decision form.

use std::collections::HashMap;

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::handlers::staff_cases::{
    CaseKind, CaseRow, CaseStatus, StaffRow, iso, kind_of, read_case, short_datetime,
};
use crate::http::panel::Choice;
use crate::moderation_mail::{self, Statement, reference};
use crate::stamp::Stamp;

pub(super) const DECISIONS: [&str; 5] = [
    "no_action",
    "warning",
    "content_removed",
    "account_suspended",
    "account_removed",
];

pub(super) const GROUNDS: [&str; 9] = [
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

pub(super) const DEFAULT_DECISION: &str = "content_removed";

pub(super) const DEFAULT_GROUND: &str = "terms_unlawful_content";

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseEmailRow {
    outgoing: bool,
    pub(super) address: String,
    pub(super) name: String,
    pub(super) subject: String,
    pub(super) body: String,
    attachments: usize,
    sent_by_name: String,
    pub(super) created: String,
    /// The `datetime` of `created`.
    pub(super) created_at: String,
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
    pub(super) room_id: String,
    /// When the message was written, for `<time datetime>`; empty when unknown.
    written_at: String,
    /// The same as Django's `SHORT_DATETIME_FORMAT`.
    written: String,
    pub(super) body: String,
    author_name: String,
    /// Django's `AgeBand` of the author; empty when the author's account is gone.
    #[ts(type = "\"13_15\" | \"16_plus\" | \"unknown\" | \"\"")]
    author_age_band: String,
    /// Django's `author_joined_at|timesince`; empty when the author's account is gone.
    author_account_age: String,
    reporter_name: String,
    pub(super) reason: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseVerdict {
    pub(super) decision: String,
    pub(super) ground: String,
    pub(super) decided_by_name: String,
    pub(super) decision_text: String,
}

/// What the decision form holds: the choices made so far and what was refused.
#[derive(Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DecisionEcho {
    pub(super) decision: String,
    pub(super) ground: String,
    pub(super) legal_provision: String,
    pub(super) suspended_until: String,
    pub(super) decision_text: String,
    pub(super) affected_account: String,
    pub(super) errors: HashMap<String, String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CaseDetail {
    pub(super) id: i64,
    pub(super) reference: String,
    pub(super) status: CaseStatus,
    pub(super) kind: CaseKind,
    pub(super) title: String,
    pub(super) child_safety: bool,
    pub(super) created: String,
    /// The `datetime` of `created`.
    pub(super) created_at: String,
    // Whom a reply goes to, by name or address.
    reply_to: Option<String>,
    pub(super) assignee_id: Option<i64>,
    pub(super) staff: Vec<Choice>,
    emails: Vec<CaseEmailRow>,
    pub(super) notices: Vec<CaseNotice>,
    chat_reports: Vec<CaseChatReport>,
    pub(super) verdict: Option<CaseVerdict>,
    decidable: bool,
    decisions: Vec<Choice>,
    grounds: Vec<Choice>,
    pub(super) form: DecisionEcho,
    // The statement of reasons the person affected would get; empty for no action.
    statement: String,
    reply_error: Option<String>,
}

#[derive(db::FromRow)]
pub(super) struct EmailRow {
    direction: String,
    pub(super) address: String,
    pub(super) name: String,
    pub(super) subject: String,
    pub(super) body: String,
    attachments: String,
    sent_by_name: Option<String>,
    pub(super) created_at: Stamp,
}

#[derive(db::FromRow)]
pub(super) struct NoticeRow {
    pub(super) id: i64,
    url: String,
    explanation: String,
    reporter_name: String,
    reporter_email: String,
    pub(super) status: String,
    pub(super) decision: String,
    pub(super) ground: String,
    pub(super) decision_text: String,
}

#[derive(db::FromRow)]
pub(super) struct ReportRow {
    pub(super) room_id: String,
    written_at: Option<Stamp>,
    pub(super) body: String,
    author_name: String,
    author_age_band: Option<String>,
    author_joined_at: Option<Stamp>,
    reporter_name: String,
    reporter_email: String,
    pub(super) reason: String,
    pub(super) status: String,
    pub(super) decision: String,
    pub(super) ground: String,
    pub(super) decision_text: String,
}

#[derive(db::FromRow)]
pub(super) struct PersonRow {
    pub(super) address: String,
    pub(super) name: String,
}

/// Django's `DECISION_LABELS`, each in its own `t` call so the catalog script finds it.
pub(super) fn decision_label(locale: Locale, value: &str) -> String {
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
pub(super) fn ground_label(locale: Locale, value: &str) -> String {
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

pub(super) fn choices(locale: Locale, values: &[&str], label: fn(Locale, &str) -> String) -> Vec<Choice> {
    values
        .iter()
        .map(|value| Choice {
            value: (*value).to_owned(),
            label: label(locale, value),
        })
        .collect()
}

pub(super) fn chat_report(context: &Context, report: ReportRow) -> CaseChatReport {
    let written = report.written_at.as_ref();
    CaseChatReport {
        written_at: written.and_then(Stamp::timestamp).map_or_default(|at| at.to_string()),
        written: written.map_or_default(|at| short_datetime(context, at)),
        author_account_age: report
            .author_joined_at
            .as_ref()
            .and_then(Stamp::timestamp)
            .map_or_default(|at| crate::dates::timesince(context.locale, at, context.now)),
        author_age_band: report.author_age_band.unwrap_or_default(),
        room_id: report.room_id,
        body: report.body,
        author_name: report.author_name,
        reporter_name: report.reporter_name,
        reason: report.reason,
    }
}

pub(super) async fn notices_of(case_id: i64) -> laravel::Result<Vec<NoticeRow>> {
    db::query!(
        "SELECT id, url, explanation, reporter_name, reporter_email, status, decision, ground,
                decision_text
           FROM content_notice WHERE case_id = {case_id} ORDER BY id"
    )
    .select_as()
    .await
}

pub(super) async fn reports_of(case_id: i64) -> laravel::Result<Vec<ReportRow>> {
    db::query!(
        "SELECT r.room_id AS room_id, r.written_at AS written_at, r.body AS body,
                COALESCE(NULLIF(r.author_name, ''), au.name, '') AS author_name,
                au.age_band AS author_age_band, au.date_joined AS author_joined_at,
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
pub(super) async fn reply_target(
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

pub(super) fn verdict(
    locale: Locale,
    case: &CaseRow,
    notices: &[NoticeRow],
    reports: &[ReportRow],
) -> Option<CaseVerdict> {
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
pub(super) fn echo_from(values: &HashMap<String, String>) -> DecisionEcho {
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
pub(super) fn preview(context: &Context, form: &DecisionEcho) -> String {
    if form.decision == "no_action" || form.ground.is_empty() {
        return String::new();
    }
    moderation_mail::statement_body(context.locale, &statement_of(context, form))
}

pub(super) fn statement_of<'a>(context: &'a Context, form: &'a DecisionEcho) -> Statement<'a> {
    Statement {
        decision: &form.decision,
        ground: &form.ground,
        legal_provision: &form.legal_provision,
        suspended_until: (!form.suspended_until.is_empty()).then(|| form.suspended_until.clone()),
        facts: &form.decision_text,
        root_domain: &context.root_sphere.domain,
        from_report: true,
    }
}

pub(super) async fn staff_choices() -> laravel::Result<Vec<Choice>> {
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

pub(super) async fn thread_of(context: &Context, case_id: i64) -> laravel::Result<Vec<CaseEmailRow>> {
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
            created: short_datetime(context, &email.created_at),
            created_at: iso(&email.created_at),
        })
        .collect())
}

pub(super) async fn detail(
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
        created: short_datetime(context, &case.created_at),
        created_at: iso(&case.created_at),
        reply_to: reply_to.map(|person| {
            if person.name.is_empty() {
                person.address
            } else {
                person.name
            }
        }),
        assignee_id: case.assignee_id,
        staff: staff_choices().await?,
        emails: thread_of(context, case_id).await?,
        verdict: verdict(locale, &case, &notices, &reports),
        notices: notices
            .into_iter()
            .map(|notice| CaseNotice {
                url: notice.url,
                explanation: notice.explanation,
                reporter_name: notice.reporter_name,
            })
            .collect(),
        chat_reports: reports.into_iter().map(|report| chat_report(context, report)).collect(),
        decidable,
        decisions: choices(locale, &DECISIONS, decision_label),
        grounds: choices(locale, &GROUNDS, ground_label),
        form,
        statement,
        reply_error,
    })
}
