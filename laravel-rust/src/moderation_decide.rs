//! Django's admin moderation actions (`decide_notices`, `decide_chat_reports`,
//! `delete_reported_messages`, `send_statement_of_reasons`) over `ModerationDecisionService`,
//! `StatementOfReasonsService` and `ParleyService.delete_reported`, for the maintainer's MCP
//! tools. They mail through the same `moderation_mail` the staff inbox uses, and delete
//! through the same `parley_push::moderate`.

use laravel::db;
use laravel::time::Timestamp;

use crate::http::context::{root_domain, stored};
use crate::moderation_mail::{self, Statement, reference};
use crate::write;

/// Django's `ModerationDecision` without `no_action`: what an actioned decision did.
pub(crate) const ACTIONS: [&str; 4] = ["warning", "content_removed", "account_suspended", "account_removed"];

/// Django's `ModerationGround`.
pub(crate) const GROUNDS: [&str; 9] = [
    "illegal_content",
    "terms_4_1_1",
    "terms_4_1_2",
    "terms_4_1_3",
    "terms_4_1_4",
    "terms_4_1_5",
    "terms_4_1_6",
    "terms_4_1_7",
    "terms_4_1_8",
];

/// Django's `ModerationVerdict`: how a report is closed.
pub(crate) struct Verdict {
    pub(crate) actioned: bool,
    /// One of [`ACTIONS`], or empty.
    pub(crate) decision: String,
    /// One of [`GROUNDS`], or empty.
    pub(crate) ground: String,
    pub(crate) legal_provision: String,
    /// `YYYY-MM-DD`.
    pub(crate) suspended_until: Option<String>,
    pub(crate) decision_text: String,
}

/// What a decision writes onto each report it closes (Django's `ModerationDecisionDict`).
struct Record {
    status: &'static str,
    decision: String,
    ground: String,
    provision: String,
    until: Option<String>,
    text: String,
}

/// The `YYYY-MM-DD` a verdict carries, as the `date` column takes it.
fn column_day(until: Option<&String>) -> Option<laravel::time::civil::Date> {
    until.and_then(|day| day.parse().ok())
}

/// Django's `_check_terms`.
fn check_terms(decision: &str, ground: &str, provision: &str, until: Option<&String>) -> Result<(), String> {
    if ground == "illegal_content" && provision.trim().is_empty() {
        return Err("Name the provision of law the content breaks.".to_owned());
    }
    if decision == "account_suspended" && until.is_none() {
        return Err("Say until when the account is suspended.".to_owned());
    }
    Ok(())
}

/// Django's `_decision_record`.
fn record_of(verdict: &Verdict) -> Result<Record, String> {
    if verdict.actioned && (verdict.decision.is_empty() || verdict.ground.is_empty()) {
        return Err("An actioned report names the action taken and its ground.".to_owned());
    }
    if verdict.decision_text.trim().is_empty() {
        return Err("Explain the decision; the reporter and the person affected read it.".to_owned());
    }
    if !verdict.actioned {
        return Ok(Record {
            status: "rejected",
            decision: "no_action".to_owned(),
            ground: String::new(),
            provision: String::new(),
            until: None,
            text: verdict.decision_text.trim().to_owned(),
        });
    }
    check_terms(
        &verdict.decision,
        &verdict.ground,
        &verdict.legal_provision,
        verdict.suspended_until.as_ref(),
    )?;
    Ok(Record {
        status: "actioned",
        decision: verdict.decision.clone(),
        ground: verdict.ground.clone(),
        provision: verdict.legal_provision.trim().to_owned(),
        until: verdict.suspended_until.clone(),
        text: verdict.decision_text.trim().to_owned(),
    })
}

/// Django's `ModerationDecisionService.check`: refuses a verdict before anything acts on it.
///
/// # Errors
///
/// The reason the verdict does not hold together.
pub(crate) fn check(verdict: &Verdict) -> Result<(), String> {
    record_of(verdict).map(|_| ())
}

#[derive(db::FromRow)]
struct Found {
    id: i64,
}

/// Django's `NoticeVerdictForm.clean_affected_account`: one account by username, email in
/// any case, or slug.
///
/// # Errors
///
/// The database's error, or (inner) why no single account answers.
pub(crate) async fn find_affected(identifier: &str) -> laravel::Result<Result<i64, String>> {
    let identifier = identifier.trim();
    let found: Vec<Found> = db::query!(
        "SELECT id FROM \"user\"
          WHERE username = {identifier} OR (NOT (email = '') AND LOWER(email) = LOWER({identifier})) OR slug = {identifier}
          ORDER BY id LIMIT 2"
    )
    .select_as()
    .await?;
    Ok(match found.as_slice() {
        [only] => Ok(only.id),
        [] => Err("No account by that username or email.".to_owned()),
        _ => Err("Several accounts match; give the username.".to_owned()),
    })
}

/// A statement of reasons recorded, and whether it reached an address.
pub(crate) struct Issued {
    pub(crate) user_id: i64,
    pub(crate) case_id: i64,
    pub(crate) mailed: bool,
}

/// Django's `ModerationDecisionsDTO`.
#[derive(Default)]
pub(crate) struct Decisions {
    pub(crate) decided: usize,
    pub(crate) statements: Vec<Issued>,
}

/// Django's `StatementOfReasons`.
pub(crate) struct StatementData<'a> {
    pub(crate) user_id: i64,
    pub(crate) case_id: Option<i64>,
    pub(crate) decision: &'a str,
    pub(crate) ground: &'a str,
    pub(crate) legal_provision: &'a str,
    pub(crate) suspended_until: Option<&'a String>,
    pub(crate) facts: &'a str,
    pub(crate) from_report: bool,
}

#[derive(db::FromRow)]
struct Account {
    email: String,
    language: String,
}

/// Django's `send_statement`: to the address on record, proven or not; `false` when there is
/// none, and staff must reach the person another way.
async fn mail_statement(
    tx: &mut db::AnyTransaction<'_>,
    case_id: i64,
    statement: &StatementData<'_>,
    domain: &str,
) -> laravel::Result<bool> {
    let user_id = statement.user_id;
    let account: Option<Account> = db::query!(tx, "SELECT email, language FROM \"user\" WHERE id = {user_id}")
        .select_one_as()
        .await?;
    let Some(account) = account.filter(|account| !account.email.is_empty()) else {
        tracing::warn!(case = %reference(case_id), user_id, "statement of reasons not mailed: no address on record");
        return Ok(false);
    };
    let words = Statement {
        decision: statement.decision,
        ground: statement.ground,
        legal_provision: statement.legal_provision.trim(),
        suspended_until: statement.suspended_until.cloned(),
        facts: statement.facts.trim(),
        root_domain: domain,
        from_report: statement.from_report,
    };
    moderation_mail::send_statement(case_id, &account.email, &account.language, &words).await?;
    Ok(true)
}

/// Django's `StatementOfReasonsService.issue`: records and mails a statement, `None` when its
/// case already holds one for that account.
///
/// # Errors
///
/// The database's error, or (inner) the term Art. 17(3) needs that is missing.
pub(crate) async fn issue(
    statement: &StatementData<'_>,
    now: Timestamp,
) -> laravel::Result<Result<Option<Issued>, String>> {
    if statement.decision == "no_action" || statement.decision.is_empty() {
        return Ok(Err("A statement of reasons explains an action taken.".to_owned()));
    }
    if let Err(reason) = check_terms(
        statement.decision,
        statement.ground,
        statement.legal_provision,
        statement.suspended_until,
    ) {
        return Ok(Err(reason));
    }
    let at = stored(now);
    let domain = root_domain().await?;
    let user_id = statement.user_id;
    let issued = write::transaction(async |tx| {
        if let Some(case_id) = statement.case_id {
            let held = db::query!(
                tx,
                "SELECT id FROM statement_of_reasons WHERE case_id = {case_id} AND user_id = {user_id} LIMIT 1"
            )
            .scalar::<i64>()
            .await?;
            if held.is_some() {
                return Ok(None);
            }
        }
        let case_id = match statement.case_id {
            Some(case_id) => case_id,
            None => db::query!(
                tx,
                "INSERT INTO moderation_case (created_at, status) VALUES ({at}, 'closed') RETURNING id"
            )
            .insert_returning_id()
            .await?
            .ok_or_else(|| laravel::abort(500))?,
        };
        let (decision, ground) = (statement.decision, statement.ground);
        let until = column_day(statement.suspended_until);
        let provision = statement.legal_provision.trim();
        let facts = statement.facts.trim();
        let from_report = statement.from_report;
        db::query!(
            tx,
            "INSERT INTO statement_of_reasons (decision, ground, legal_provision, suspended_until, facts,
                   from_report, automated, created_at, case_id, user_id)
             VALUES ({decision}, {ground}, {provision}, {until}, {facts}, {from_report}, FALSE, {at}, {case_id},
                   {user_id})"
        )
        .insert()
        .await?;
        let mailed = mail_statement(tx, case_id, statement, &domain).await?;
        Ok(Some(Issued {
            user_id,
            case_id,
            mailed,
        }))
    })
    .await?;
    if let Some(issued) = &issued {
        crate::note!(
            case = %reference(issued.case_id),
            user_id,
            decision = statement.decision,
            ground = statement.ground,
            from_report = statement.from_report,
            mailed = issued.mailed,
            "statement of reasons issued"
        );
    }
    Ok(Ok(issued))
}

/// Django's `_case_of`: a report filed before cases existed opens one.
async fn case_of(tx: &mut db::AnyTransaction<'_>, case_id: Option<i64>, at: &str) -> laravel::Result<i64> {
    match case_id {
        Some(case_id) => Ok(case_id),
        None => db::query!(
            tx,
            "INSERT INTO moderation_case (created_at, status) VALUES ({at}, 'open') RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500)),
    }
}

/// Django's `_explain`: an actioned decision with a ground owes the affected account a statement.
async fn explain(record: &Record, user_id: i64, case_id: i64, now: Timestamp) -> laravel::Result<Option<Issued>> {
    if record.status != "actioned" || record.ground.is_empty() {
        return Ok(None);
    }
    let statement = StatementData {
        user_id,
        case_id: Some(case_id),
        decision: &record.decision,
        ground: &record.ground,
        legal_provision: &record.provision,
        suspended_until: record.until.as_ref(),
        facts: &record.text,
        from_report: true,
    };
    issue(&statement, now).await?.map_err(laravel::Error::msg)
}

#[derive(db::FromRow)]
struct NoticeRow {
    case_id: Option<i64>,
    reporter_email: String,
    language: String,
}

/// Django's `decide_notices`: closes the open notices among `notice_ids` with one verdict.
///
/// # Errors
///
/// The database's error, or (inner) why the verdict does not hold together.
pub(crate) async fn decide_notices(
    notice_ids: &[i64],
    verdict: &Verdict,
    affected: Option<i64>,
    now: Timestamp,
) -> laravel::Result<Result<Decisions, String>> {
    let record = match record_of(verdict) {
        Ok(record) => record,
        Err(reason) => return Ok(Err(reason)),
    };
    if affected.is_some() && notice_ids.len() > 1 {
        return Ok(Err(
            "Name an affected account only when deciding a single notice.".to_owned()
        ));
    }
    let at = stored(now);
    let Record {
        status: status_text,
        decision,
        ground,
        provision,
        until,
        text,
    } = &record;
    let status = *status_text;
    let until = column_day(until.as_ref());
    let decisions = write::transaction(async |tx| {
        let mut decisions = Decisions::default();
        for id in notice_ids {
            let notice: Option<NoticeRow> = db::query!(
                tx,
                "SELECT case_id, reporter_email, language FROM content_notice WHERE id = {id}"
            )
            .select_one_as()
            .await?;
            let Some(notice) = notice else {
                continue;
            };
            let closed = db::query!(
                tx,
                "UPDATE content_notice SET status = {status}, decision = {decision}, ground = {ground},
                        legal_provision = {provision}, suspended_until = {until}, decision_text = {text},
                        resolved_at = {at}
                  WHERE id = {id} AND status = 'open'"
            )
            .update()
            .await?;
            if closed == 0 {
                continue;
            }
            decisions.decided = decisions.decided.saturating_add(1);
            let case_id = case_of(tx, notice.case_id, at.as_str()).await?;
            if !notice.reporter_email.is_empty() {
                moderation_mail::send_outcome(
                    case_id,
                    &notice.reporter_email,
                    &notice.language,
                    status == "actioned",
                    text,
                )
                .await?;
            }
            if let Some(user_id) = affected {
                decisions
                    .statements
                    .extend(explain(&record, user_id, case_id, now).await?);
            }
        }
        Ok(decisions)
    })
    .await?;
    crate::note!(status, count = decisions.decided, "content notices decided");
    Ok(Ok(decisions))
}

#[derive(db::FromRow)]
struct ReportRow {
    case_id: Option<i64>,
    room_id: String,
    message_id: i64,
    reported_user_id: Option<i64>,
    /// Empty unless proven: Django's `send_outcome` mails an account only at a proven address.
    reporter_email: String,
    reporter_language: String,
}

/// Django's `decide_chat_reports`: closes the open chat reports among `report_ids`, and each
/// reported author hears once per message.
///
/// # Errors
///
/// The database's error, or (inner) why the verdict does not hold together.
pub(crate) async fn decide_chat_reports(
    report_ids: &[i64],
    verdict: &Verdict,
    now: Timestamp,
) -> laravel::Result<Result<Decisions, String>> {
    let record = match record_of(verdict) {
        Ok(record) => record,
        Err(reason) => return Ok(Err(reason)),
    };
    let at = stored(now);
    let Record {
        status: status_text,
        decision,
        ground,
        provision,
        until,
        text,
    } = &record;
    let status = *status_text;
    let until = column_day(until.as_ref());
    let decisions = write::transaction(async |tx| {
        let mut decisions = Decisions::default();
        let mut explained: Vec<(i64, String, i64)> = Vec::new();
        for id in report_ids {
            let report: Option<ReportRow> = db::query!(
                tx,
                "SELECT r.case_id AS case_id, r.room_id AS room_id, r.message_id AS message_id,
                        r.reported_user_id AS reported_user_id,
                        CASE WHEN ru.email_verified THEN ru.email ELSE '' END AS reporter_email,
                        ru.language AS reporter_language
                   FROM parley_report r JOIN \"user\" ru ON ru.id = r.reporter_id
                  WHERE r.id = {id}"
            )
            .select_one_as()
            .await?;
            let Some(report) = report else {
                continue;
            };
            let closed = db::query!(
                tx,
                "UPDATE parley_report SET status = {status}, decision = {decision}, ground = {ground},
                        legal_provision = {provision}, suspended_until = {until}, decision_text = {text},
                        resolved_at = COALESCE(resolved_at, {at})
                  WHERE id = {id} AND status = 'open'"
            )
            .update()
            .await?;
            if closed == 0 {
                continue;
            }
            decisions.decided = decisions.decided.saturating_add(1);
            let case_id = case_of(tx, report.case_id, at.as_str()).await?;
            if !report.reporter_email.is_empty() {
                moderation_mail::send_outcome(
                    case_id,
                    &report.reporter_email,
                    &report.reporter_language,
                    status == "actioned",
                    text,
                )
                .await?;
            }
            let Some(user_id) = report.reported_user_id else {
                continue;
            };
            let key = (user_id, report.room_id, report.message_id);
            if explained.contains(&key) {
                continue;
            }
            explained.push(key);
            decisions
                .statements
                .extend(explain(&record, user_id, case_id, now).await?);
        }
        Ok(decisions)
    })
    .await?;
    crate::note!(status, count = decisions.decided, "chat reports decided");
    Ok(Ok(decisions))
}

/// Django's `ParleyModerationResult`.
pub(crate) struct Deleted {
    pub(crate) deleted: usize,
    pub(crate) failed: usize,
}

/// Django's `ParleyService.delete_reported`: each message deleted for everyone, as staff, and
/// its reports resolved. Called with no transaction open; a message whose room does not
/// answer stays reported.
///
/// # Errors
///
/// The database's error.
pub(crate) async fn delete_messages(mut messages: Vec<(String, i64)>, now: Timestamp) -> laravel::Result<Deleted> {
    messages.sort_unstable();
    messages.dedup();
    let mut outcome = Deleted { deleted: 0, failed: 0 };
    let resolved_at = stored(now);
    for (room_id, message_id) in messages {
        if !crate::parley_push::moderate(&room_id, message_id, now).await? {
            tracing::error!(room_id, message_id, "parley staff deletion failed");
            outcome.failed = outcome.failed.saturating_add(1);
            continue;
        }
        db::query!(
            "UPDATE parley_report SET resolved_at = {resolved_at}
              WHERE room_id = {room_id} AND message_id = {message_id} AND resolved_at IS NULL"
        )
        .update()
        .await?;
        crate::note!(room_id, message_id, "parley message deleted by staff");
        outcome.deleted = outcome.deleted.saturating_add(1);
    }
    Ok(outcome)
}

#[derive(db::FromRow)]
struct Reported {
    room_id: String,
    message_id: i64,
}

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

/// What Django's `delete_reported_messages` action did.
pub(crate) struct Removal {
    pub(crate) deleted: Deleted,
    pub(crate) decisions: Decisions,
}

/// Django's `delete_reported_messages`: deletes the messages the reports name, then closes as
/// actioned (content removed) every open report of each message it reached.
///
/// # Errors
///
/// The database's error, or (inner) why the verdict does not hold together.
pub(crate) async fn delete_reported_messages(
    report_ids: &[i64],
    verdict: &Verdict,
    now: Timestamp,
) -> laravel::Result<Result<Removal, String>> {
    if let Err(reason) = check(verdict) {
        return Ok(Err(reason));
    }
    let mut messages = Vec::new();
    for id in report_ids {
        let found: Option<Reported> = db::query!("SELECT room_id, message_id FROM parley_report WHERE id = {id}")
            .select_one_as()
            .await?;
        messages.extend(found.map(|found| (found.room_id, found.message_id)));
    }
    let deleted = delete_messages(messages.clone(), now).await?;
    let mut removed = Vec::new();
    for (room_id, message_id) in &messages {
        let rows: Vec<Id> = db::query!(
            "SELECT id FROM parley_report
              WHERE room_id = {room_id} AND message_id = {message_id} AND status = 'open'
                AND resolved_at IS NOT NULL
              ORDER BY id"
        )
        .select_as()
        .await?;
        for Id { id } in rows {
            if !removed.contains(&id) {
                removed.push(id);
            }
        }
    }
    let decisions = if removed.is_empty() {
        Decisions::default()
    } else {
        decide_chat_reports(&removed, verdict, now)
            .await?
            .map_err(laravel::Error::msg)?
    };
    Ok(Ok(Removal { deleted, decisions }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn verdict(actioned: bool, decision: &str, ground: &str) -> Verdict {
        Verdict {
            actioned,
            decision: decision.to_owned(),
            ground: ground.to_owned(),
            legal_provision: String::new(),
            suspended_until: None,
            decision_text: "Facts.".to_owned(),
        }
    }

    #[test]
    fn a_verdict_is_refused_as_djangos_decision_record_refuses_it() {
        assert_eq!(
            check(&verdict(true, "", "terms_4_1_4")),
            Err("An actioned report names the action taken and its ground.".to_owned())
        );
        assert_eq!(
            check(&verdict(true, "content_removed", "illegal_content")),
            Err("Name the provision of law the content breaks.".to_owned())
        );
        assert_eq!(
            check(&verdict(true, "account_suspended", "terms_4_1_4")),
            Err("Say until when the account is suspended.".to_owned())
        );
        let mut blank = verdict(false, "", "");
        blank.decision_text = "  ".to_owned();
        assert_eq!(
            check(&blank),
            Err("Explain the decision; the reporter and the person affected read it.".to_owned())
        );
        assert_eq!(check(&verdict(false, "", "")), Ok(()));
    }
}
