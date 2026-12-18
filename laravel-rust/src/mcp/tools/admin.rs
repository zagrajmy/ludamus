//! Maintainer tools for what staff did in Django's admin, which is not ported: account flags,
//! sphere memberships, restoring a deleted event, the moderation actions and the age range. Django has no such tools; their catalog
//! entries live in `resources/mcp/maintainer-admin.jsonl`, after Django's own.

use serde_json::json;

use crate::admin::{self, Flag, Membership, Role};
use crate::http::handlers::crowd_privacy::{AgeAnswer, AgeSet, set_age};
use crate::mcp::args::Args;
use crate::mcp::json::dumps;
use crate::mcp::tools::{Outcome, ToolError, refuse};
use crate::moderation_decide::{
    self, ACTIONS, Decisions, GROUNDS, Issued, StatementData, Verdict, decide_chat_reports, decide_notices,
    find_affected, issue,
};

/// The admin form's `title` and `url` limits.
const TITLE_MAX_LENGTH: usize = 255;
const URL_MAX_LENGTH: usize = 512;

async fn set_flag(mut args: Args, flag: Flag, field: &str) -> Outcome {
    let identifier = args.string("user");
    let value = args.flag(field, true);
    refuse!(args.finish());
    let Some(user_id) = admin::set_flag(&identifier, flag, value).await? else {
        return Ok(Err(ToolError::NotFound));
    };
    Ok(Ok(dumps(&json!({ "user_id": user_id, field: value }))))
}

pub(super) async fn set_user_staff(args: Args) -> Outcome {
    set_flag(args, Flag::Staff, "is_staff").await
}

pub(super) async fn set_user_superuser(args: Args) -> Outcome {
    set_flag(args, Flag::Superuser, "is_superuser").await
}

pub(super) async fn set_user_active(args: Args) -> Outcome {
    set_flag(args, Flag::Active, "is_active").await
}

pub(super) async fn set_sphere_role(mut args: Args) -> Outcome {
    let sphere_id = args.int("sphere_id");
    let identifier = args.string("user");
    let role = args.string("role");
    refuse!(args.finish());
    let parsed = match role.as_str() {
        "none" => None,
        other => match Role::parse(other) {
            Some(parsed) => Some(parsed),
            None => {
                return Ok(Err(ToolError::Message(
                    "role must be one of: manager, comms, none".to_owned(),
                )));
            }
        },
    };
    match admin::set_sphere_role(sphere_id, &identifier, parsed).await? {
        Membership::NoSphere | Membership::NoUser => Ok(Err(ToolError::NotFound)),
        Membership::Set { user_id } => Ok(Ok(dumps(
            &json!({ "sphere_id": sphere_id, "user_id": user_id, "role": role }),
        ))),
    }
}

pub(super) async fn restore_event(mut args: Args) -> Outcome {
    let event_id = args.int("event_id");
    refuse!(args.finish());
    if !admin::restore_event(event_id).await? {
        return Ok(Err(ToolError::NotFound));
    }
    Ok(Ok(dumps(&json!({ "restored": event_id }))))
}

pub(super) async fn send_notification(mut args: Args) -> Outcome {
    let user_ids = args.ints("user_ids");
    let kind = args.string("kind");
    let title = args.text("title", TITLE_MAX_LENGTH);
    let body = args.string_or("body", "");
    let url = args.string_or("url", "");
    refuse!(args.finish());
    if !admin::NOTIFICATION_KINDS.contains(&kind.as_str()) {
        return Ok(Err(ToolError::Message(format!(
            "kind must be one of: {}",
            admin::NOTIFICATION_KINDS.join(", ")
        ))));
    }
    if url.chars().count() > URL_MAX_LENGTH {
        return Ok(Err(ToolError::Message(format!(
            "url must be at most {URL_MAX_LENGTH} characters"
        ))));
    }
    let sent = admin::ring_as_written(&user_ids, (&kind, &title, &body, &url)).await?;
    Ok(Ok(dumps(&json!({ "sent": sent }))))
}

/// Django's `DECISION_TEXT_MAX_LENGTH` and `LEGAL_PROVISION_MAX_LENGTH`.
const DECISION_TEXT_MAX_LENGTH: usize = 5000;
const LEGAL_PROVISION_MAX_LENGTH: usize = 255;

/// A `YYYY-MM-DD` day, as Django's `DateField` reads it.
fn day(args: &mut Args, field: &str) -> Option<String> {
    let typed = args.optional_string(field).filter(|typed| !typed.trim().is_empty())?;
    let typed = typed.trim().to_owned();
    if typed.parse::<laravel::time::civil::Date>().is_err() {
        args.problem(field, "Input should be a valid date");
        return None;
    }
    Some(typed)
}

/// Django's `VerdictForm`: actioned or rejected, what was done, its ground and the text.
fn verdict(args: &mut Args) -> Verdict {
    let status = args.choice("status", &["actioned", "rejected"]);
    let decision = args.optional_choice("decision", &ACTIONS).unwrap_or_default();
    let ground = args.optional_choice("ground", &GROUNDS).unwrap_or_default();
    let legal_provision = args.string_or("legal_provision", "");
    if legal_provision.chars().count() > LEGAL_PROVISION_MAX_LENGTH {
        args.invalid_length("legal_provision", LEGAL_PROVISION_MAX_LENGTH);
    }
    let suspended_until = day(args, "suspended_until");
    let decision_text = args.text("decision_text", DECISION_TEXT_MAX_LENGTH);
    Verdict {
        actioned: status == "actioned",
        decision,
        ground,
        legal_provision,
        suspended_until,
        decision_text,
    }
}

/// Django's `_report_statements`: who heard, and whom staff must reach another way.
fn reported(mut fields: serde_json::Map<String, serde_json::Value>, statements: &[Issued]) -> String {
    let mailed = statements.iter().filter(|statement| statement.mailed).count();
    let unreached: Vec<i64> = statements
        .iter()
        .filter(|statement| !statement.mailed)
        .map(|statement| statement.user_id)
        .collect();
    fields.insert("statements_mailed".to_owned(), json!(mailed));
    fields.insert("statements_unreached_user_ids".to_owned(), json!(unreached));
    dumps(&serde_json::Value::Object(fields))
}

fn decided(decisions: &Decisions) -> serde_json::Map<String, serde_json::Value> {
    let mut fields = serde_json::Map::new();
    fields.insert("decided".to_owned(), json!(decisions.decided));
    fields
}

/// Django's `decide_notices` admin action.
pub(super) async fn decide_notice(mut args: Args) -> Outcome {
    let notice_ids = args.ints("notice_ids");
    let verdict = verdict(&mut args);
    let affected = args
        .optional_string("affected_account")
        .filter(|typed| !typed.trim().is_empty());
    refuse!(args.finish());
    let affected = match affected {
        None => None,
        Some(identifier) => match find_affected(&identifier).await? {
            Ok(user_id) => Some(user_id),
            Err(reason) => return Ok(Err(ToolError::Message(format!("affected_account: {reason}")))),
        },
    };
    let decisions = refuse!(
        decide_notices(&notice_ids, &verdict, affected, laravel::now().timestamp())
            .await?
            .map_err(ToolError::Message)
    );
    let mut fields = decided(&decisions);
    if verdict.actioned && affected.is_none() {
        fields.insert(
            "warning".to_owned(),
            json!("No statement of reasons went out: no affected account was named. Send one with send_statement_of_reasons if someone's content was acted on."),
        );
    }
    Ok(Ok(reported(fields, &decisions.statements)))
}

/// Django's `decide_chat_reports` admin action.
pub(super) async fn decide_chat_report(mut args: Args) -> Outcome {
    let report_ids = args.ints("report_ids");
    let verdict = verdict(&mut args);
    refuse!(args.finish());
    let decisions = refuse!(
        decide_chat_reports(&report_ids, &verdict, laravel::now().timestamp())
            .await?
            .map_err(ToolError::Message)
    );
    Ok(Ok(reported(decided(&decisions), &decisions.statements)))
}

/// Django's `delete_reported_messages` admin action: always actioned, as content removed.
pub(super) async fn delete_reported_messages(mut args: Args) -> Outcome {
    let report_ids = args.ints("report_ids");
    let ground = args.choice("ground", &GROUNDS);
    let legal_provision = args.string_or("legal_provision", "");
    if legal_provision.chars().count() > LEGAL_PROVISION_MAX_LENGTH {
        args.invalid_length("legal_provision", LEGAL_PROVISION_MAX_LENGTH);
    }
    let decision_text = args.text("decision_text", DECISION_TEXT_MAX_LENGTH);
    refuse!(args.finish());
    let verdict = Verdict {
        actioned: true,
        decision: "content_removed".to_owned(),
        ground,
        legal_provision,
        suspended_until: None,
        decision_text,
    };
    let removal = refuse!(
        moderation_decide::delete_reported_messages(&report_ids, &verdict, laravel::now().timestamp())
            .await?
            .map_err(ToolError::Message)
    );
    let mut fields = decided(&removal.decisions);
    fields.insert("deleted".to_owned(), json!(removal.deleted.deleted));
    fields.insert("failed".to_owned(), json!(removal.deleted.failed));
    Ok(Ok(reported(fields, &removal.decisions.statements)))
}

/// The `send_statement_of_reasons` action on Django's Users admin: staff acted on their own.
pub(super) async fn send_statement_of_reasons(mut args: Args) -> Outcome {
    let user_ids = args.ints("user_ids");
    let decision = args.choice("decision", &ACTIONS);
    let ground = args.choice("ground", &GROUNDS);
    let legal_provision = args.string_or("legal_provision", "");
    if legal_provision.chars().count() > LEGAL_PROVISION_MAX_LENGTH {
        args.invalid_length("legal_provision", LEGAL_PROVISION_MAX_LENGTH);
    }
    let suspended_until = day(&mut args, "suspended_until");
    let facts = args.text("facts", DECISION_TEXT_MAX_LENGTH);
    refuse!(args.finish());
    let now = laravel::now().timestamp();
    let mut statements = Vec::new();
    for user_id in user_ids {
        if !admin::exists(user_id).await? {
            continue;
        }
        let statement = StatementData {
            user_id,
            case_id: None,
            decision: &decision,
            ground: &ground,
            legal_provision: &legal_provision,
            suspended_until: suspended_until.as_ref(),
            facts: &facts,
            from_report: false,
        };
        statements.extend(refuse!(issue(&statement, now).await?.map_err(ToolError::Message)));
    }
    Ok(Ok(reported(serde_json::Map::new(), &statements)))
}

/// The age range on Django's Users admin, through the profile's own path: a new range takes a
/// new privacy revision, and below 13 the account is disabled.
pub(super) async fn set_user_age_band(mut args: Args) -> Outcome {
    let identifier = args.string("user");
    let band = args.choice("age_band", &["16_plus", "13_15", "under_13"]);
    refuse!(args.finish());
    let Some(answer) = AgeAnswer::parse(&band) else {
        return Ok(Err(ToolError::NotFound));
    };
    let Some(user_id) = admin::find_user(&identifier).await? else {
        return Ok(Err(ToolError::NotFound));
    };
    let result = match set_age(user_id, answer).await? {
        AgeSet::Disabled => json!({ "user_id": user_id, "age_band": "unknown", "is_active": false }),
        AgeSet::Saved { dropped } => {
            json!({ "user_id": user_id, "age_band": band, "subscriptions_dropped": dropped })
        }
    };
    Ok(Ok(dumps(&result)))
}

/// Django's `User.email` limit.
const EMAIL_MAX_LENGTH: usize = 254;
const CREATE_USER_FIELDS: &[&str] = &["email", "name", "language"];

/// An account made ahead of its person. No password is taken or made: nothing in the app checks
/// one, and sign-in knows an account by the provider's subject only, so the claim link is the
/// one way in.
pub(super) async fn create_user(mut args: Args) -> Outcome {
    args.forbid_extra(CREATE_USER_FIELDS);
    let email = args.text("email", EMAIL_MAX_LENGTH).trim().to_owned();
    let name = args.name("name", false).unwrap_or_default();
    let language = args.optional_choice("language", &["en", "pl"]).unwrap_or_default();
    if args.is_string("email") && !crate::http::handlers::crowd_profile::valid_email(&email) {
        args.problem("email", "value is not a valid email address");
    }
    refuse!(args.finish());
    let invitation = crate::accounts::Invitation {
        email: &email,
        name: &name,
        language: &language,
    };
    let now = laravel::now().timestamp().as_second();
    let Some(invited) = crate::accounts::invite(&invitation, now).await? else {
        return Ok(Err(ToolError::Message(
            "An account already has or is confirming this address; see find_users.".to_owned(),
        )));
    };
    let origin = crate::deployment::link_origin(&crate::http::context::root_domain().await?);
    Ok(Ok(dumps(&json!({
        "id": invited.id,
        "slug": invited.slug,
        "email": email,
        "email_verified": false,
        "claim_url": format!("{origin}/crowd/claim/{}/", invited.token),
    }))))
}
