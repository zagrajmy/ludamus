//! The decision on a case, and telling the people it concerns.

use laravel::prelude::*;
use laravel::{db, inertia};

use crate::http::context::{Context, Locale};
use crate::http::handlers::staff_cases::detail::{DecisionEcho, NoticeRow, detail, echo_from, notices_of};
use crate::http::handlers::staff_cases::{StaffRow, read_case, render, staff_member, to_case};
use crate::http::handlers::staff_thread::{self, Post};
use crate::moderation_decide::{self, Verdict};
use crate::moderation_mail::reference;
use crate::write;

pub(super) const DECISION_TEXT_MAX_LENGTH: usize = 5000;

pub(super) const LEGAL_PROVISION_MAX_LENGTH: usize = 255;

/// Django's `DecisionForm` with `_decision_record` and `_check_terms`: the field errors
/// first, then the reason a whole decision does not hold together.
pub(super) fn check(locale: Locale, form: &mut DecisionEcho) {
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
pub(super) async fn find_account(identifier: &str) -> laravel::Result<Option<i64>> {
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

/// A case's chat report still open.
#[derive(db::FromRow, Clone)]
pub(super) struct OpenReport {
    pub(super) id: i64,
    pub(super) room_id: String,
    message_id: i64,
}

pub(super) async fn open_reports(case_id: i64) -> laravel::Result<Vec<OpenReport>> {
    db::query!(
        "SELECT r.id, r.room_id, r.message_id FROM parley_report r
          WHERE r.case_id = {case_id} AND r.status = 'open' ORDER BY r.id"
    )
    .select_as()
    .await
}

/// Django's `ParleyService.delete_reported`: each reported message deleted for everyone, as
/// staff, and its reports resolved. Called with no transaction open; the count is of the
/// messages whose room did not answer, which stay reported.
pub(super) async fn delete_reported(reports: &[OpenReport], now: laravel::time::Timestamp) -> laravel::Result<usize> {
    let messages = reports
        .iter()
        .map(|report| (report.room_id.clone(), report.message_id))
        .collect();
    Ok(moderation_decide::delete_messages(messages, now).await?.failed)
}

/// What a decision settled: notices, then chat reports.
pub(super) struct Decided {
    pub(super) notices: usize,
    pub(super) reports: usize,
}

pub(super) fn verdict_of(form: &DecisionEcho) -> Verdict {
    Verdict {
        actioned: form.decision != "no_action",
        decision: form.decision.clone(),
        ground: form.ground.clone(),
        legal_provision: form.legal_provision.clone(),
        suspended_until: (!form.suspended_until.is_empty()).then(|| form.suspended_until.clone()),
        decision_text: form.decision_text.clone(),
    }
}

/// Django's `StaffCaseService.decide`, its transaction: the open chat reports and notices are
/// closed as the admin closes them, and the case with them. `None` when another request
/// decided them since this one read the case.
pub(super) async fn decide_and_tell(
    context: &Context,
    (case_id, staff): (i64, &StaffRow),
    (open_notices, open_reports): (&[NoticeRow], &[OpenReport]),
    (verdict, affected): (&Verdict, Option<i64>),
) -> laravel::Result<Option<Decided>> {
    let now = context.now;
    let at = context.now_stored();
    let notice_ids: Vec<i64> = open_notices.iter().map(|notice| notice.id).collect();
    let report_ids: Vec<i64> = open_reports.iter().map(|report| report.id).collect();
    write::transaction(async |tx| {
        let reports = Box::pin(moderation_decide::decide_chat_reports(&report_ids, verdict, now))
            .await?
            .map_err(laravel::Error::msg)?
            .decided;
        let notices = Box::pin(moderation_decide::decide_notices(&notice_ids, verdict, affected, now))
            .await?
            .map_err(laravel::Error::msg)?
            .decided;
        if reports == 0 && notices == 0 {
            return Ok(None);
        }
        let staff_id = staff.id;
        db::query!(
            tx,
            "UPDATE moderation_case SET decided_by_id = {staff_id}, status = 'closed' WHERE id = {case_id}"
        )
        .update()
        .await?;
        let decision = Post::Decision {
            staff: &staff.name,
            actioned: verdict.actioned,
            text: &verdict.decision_text,
        };
        let nonce = laravel::str::uuid().simple().to_string();
        staff_thread::post(case_id, &decision, &nonce, &at).await?;
        Ok(Some(Decided { notices, reports }))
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
        return render(&context, status, Some(detail)).await;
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
            return render(&context, status, Some(detail)).await;
        }
        Some(user_id)
    };
    let verdict = verdict_of(&form);
    // NOTE: deleted before the decision commits; a miss leaves it open.
    if !reports.is_empty() && form.decision == "content_removed" && delete_reported(&reports, context.now).await? > 0 {
        inertia::flash(
            "error",
            locale.t("The chat did not answer, so nothing was removed or decided. Try again."),
        )?;
        return Ok(to_case(case_id));
    }
    let decided = Box::pin(decide_and_tell(
        &context,
        (case_id, &staff),
        (&notices, &reports),
        (&verdict, affected),
    ))
    .await?;
    let Some(decided) = decided else {
        inertia::flash("error", locale.t("Nothing in this case is waiting for a decision."))?;
        return Ok(to_case(case_id));
    };
    crate::note!(
        case = %reference(case_id),
        status = if verdict.actioned { "actioned" } else { "rejected" },
        decision = %form.decision,
        notices = decided.notices,
        reports = decided.reports,
        "staff case decided"
    );
    inertia::flash("success", locale.t("Decision recorded. The case is closed."))?;
    Ok(to_case(case_id))
}
