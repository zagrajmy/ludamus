//! Django's `EncounterCalendarReplyView` and `EncounterReplyService`: a guest's calendar answers
//! an encounter invite by mailing an iTIP REPLY to the invite's organizer address; the Email
//! Worker posts that mail here raw, with the address it was delivered to in `X-Envelope-To`.
//! Accepting signs an invitee's account up, or marks an invitee without one as coming; declining
//! gives the spot up. The calendar already shows the answer, so nothing is mailed back unless
//! the encounter is full.

use laravel::db;
use laravel::prelude::*;
use sha2::{Digest, Sha256};

use crate::encounter_mail::{self, Guest, Reason};
use crate::http::handlers::encounters::{EncounterRow, calendar_encounter, encounter_in, taken};
use crate::http::handlers::staff_mail::calendar_parts;
use crate::write;

/// Django's `CalendarReply`.
#[derive(Debug, PartialEq, Eq)]
struct CalendarReply {
    uid: String,
    attendee_email: String,
    partstat: String,
}

/// Django's `_content_line`: a quoted parameter value may hold the `:` and `;` that otherwise
/// split the property name, its parameters and its value.
fn content_line(line: &str) -> (String, Vec<String>, String) {
    let mut parts: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for (index, character) in line.char_indices() {
        match character {
            '"' => {
                quoted = !quoted;
                current.push(character);
            }
            ';' | ':' if !quoted => {
                parts.push(std::mem::take(&mut current));
                if character == ':' {
                    let name = parts.remove(0);
                    let value = line.get(index.saturating_add(1)..).unwrap_or_default().to_owned();
                    return (name, parts, value);
                }
            }
            _ => current.push(character),
        }
    }
    (line.to_owned(), Vec::new(), String::new())
}

/// Django's `parse_reply`: an iTIP REPLY's UID, first attendee and their answer.
fn parse_reply(text: &str) -> Option<CalendarReply> {
    let unfolded = text
        .replace("\r\n ", "")
        .replace("\r\n\t", "")
        .replace("\n ", "")
        .replace("\n\t", "");
    let (mut method, mut uid, mut email) = (String::new(), String::new(), String::new());
    let mut partstat: Option<String> = None;
    for line in unfolded.lines() {
        let (name, params, value) = content_line(line);
        match name.to_ascii_uppercase().as_str() {
            "METHOD" => method = value.trim().to_ascii_uppercase(),
            "UID" if uid.is_empty() => value.trim().clone_into(&mut uid),
            "ATTENDEE" if email.is_empty() => {
                let (scheme, address) = value.trim().split_once(':').unwrap_or(("", ""));
                email = if scheme.eq_ignore_ascii_case("mailto") {
                    address.trim().to_lowercase()
                } else {
                    String::new()
                };
                partstat = params.iter().find_map(|param| {
                    let (key, found) = param.split_once('=')?;
                    key.eq_ignore_ascii_case("PARTSTAT")
                        .then(|| found.trim_matches('"').to_ascii_uppercase())
                });
            }
            _ => {}
        }
    }
    let partstat = partstat.filter(|answer| {
        matches!(
            answer.as_str(),
            "NEEDS-ACTION" | "ACCEPTED" | "DECLINED" | "TENTATIVE" | "DELEGATED"
        )
    })?;
    (method == "REPLY" && !uid.is_empty() && !email.is_empty()).then_some(CalendarReply {
        uid,
        attendee_email: email,
        partstat,
    })
}

/// Django's `SignedReplyAddress.matches`.
fn signed_for(address: &str, reply: &CalendarReply) -> bool {
    let settings = crate::deployment::settings();
    let expected = settings.encounter_reply_email.trim().to_lowercase();
    let (Some((expected_local, expected_domain)), Some((local, domain))) = (
        expected.split_once('@'),
        address
            .trim()
            .to_lowercase()
            .split_once('@')
            .map(|(l, d)| (l.to_owned(), d.to_owned())),
    ) else {
        return false;
    };
    let (base, token) = local.split_once('+').unwrap_or((local.as_str(), ""));
    let secret = laravel::config()
        .section::<crate::django_session::Django>()
        .secret_key
        .clone();
    let code = reply.uid.strip_suffix("@ludamus").unwrap_or_default();
    let wanted = encounter_mail::reply_token(code, &reply.attendee_email, &secret);
    // NOTE: digests of both, compared whole, so the time taken says nothing about the token.
    !expected_local.is_empty()
        && base == expected_local
        && domain == expected_domain
        && Sha256::digest(token.as_bytes()) == Sha256::digest(wanted.as_bytes())
}

fn answer(status: StatusCode, body: &serde_json::Value) -> Response {
    (status, [("content-type", "application/json")], body.to_string()).into_response()
}

pub(crate) async fn hook(request: Request) -> laravel::Result<Response> {
    let secret = crate::deployment::settings().encounter_reply_webhook_secret;
    if secret.is_empty() {
        return Err(laravel::abort(404));
    }
    let bearer = request.header("authorization").unwrap_or_default();
    if Sha256::digest(bearer.as_bytes()) != Sha256::digest(format!("Bearer {secret}").as_bytes()) {
        return Ok(answer(StatusCode::UNAUTHORIZED, &serde_json::json!({})));
    }
    let address = request.header("x-envelope-to").unwrap_or_default().to_owned();
    let raw = request.content().map_or_default(|bytes| bytes.to_vec());
    let reply = calendar_parts(&raw).iter().find_map(|text| parse_reply(text));
    let Some(reply) = reply.filter(|_| !address.is_empty()) else {
        crate::note!("calendar reply webhook: no iTIP REPLY in the message");
        return Ok(answer(
            StatusCode::UNPROCESSABLE_ENTITY,
            &serde_json::json!({ "error": "Not a calendar reply." }),
        ));
    };
    if !signed_for(&address, &reply) {
        // NOTE: domains only; a mismatch is mostly a client answering from an alias.
        tracing::warn!(
            uid = reply.uid,
            attendee_domain = reply.attendee_email.rsplit('@').next().unwrap_or_default(),
            to_domain = address.rsplit('@').next().unwrap_or_default(),
            "calendar reply: token does not match"
        );
        return Ok(answer(
            StatusCode::FORBIDDEN,
            &serde_json::json!({ "outcome": "forged" }),
        ));
    }
    let outcome = apply(crate::deployment::request_scheme(&request), &reply).await?;
    crate::note!(uid = reply.uid, outcome, "calendar reply");
    Ok(answer(StatusCode::OK, &serde_json::json!({ "outcome": outcome })))
}

#[derive(db::FromRow)]
struct Home {
    sphere_id: i64,
    encounters_policy: String,
    domain: String,
}

#[derive(db::FromRow)]
struct Account {
    id: i64,
    name: String,
}

/// Django's `apply_calendar_reply` once the address proved the reply answers our invite.
async fn apply(scheme: &str, reply: &CalendarReply) -> laravel::Result<&'static str> {
    let code = reply.uid.strip_suffix("@ludamus").unwrap_or_default().to_owned();
    let home: Option<Home> = db::query!(
        "SELECT e.sphere_id AS sphere_id, s.encounters_policy AS encounters_policy, d.domain AS domain
           FROM encounter e JOIN sphere s ON s.id = e.sphere_id JOIN django_site d ON d.id = s.site_id
          WHERE e.share_code = {code}"
    )
    .select_one_as()
    .await?;
    // NOTE: the site 404s every encounter route of a sphere that stopped running encounters; a
    // late calendar answer gets no further.
    let Some(home) = home.filter(|home| home.encounters_policy != "none") else {
        return Ok("ignored");
    };
    let Some(EncounterRow { id: encounter_id, .. }) = encounter_in(home.sphere_id, &code).await? else {
        return Ok("ignored");
    };
    let email = reply.attendee_email.as_str();
    let account: Option<Account> =
        db::query!("SELECT id, name FROM \"user\" WHERE NOT (email = '') AND LOWER(email) = {email}")
            .select_one_as()
            .await?;
    let origin = format!("{scheme}://{}", home.domain);
    write::transaction(async |_| {
        // SAFETY: two answers at once must not both count the last free place, nor sign one
        // person up twice. The row is read again under the lock, as its limit may have changed.
        write::lock_row("encounter", encounter_id).await?;
        let Some(row) = encounter_in(home.sphere_id, &code).await? else {
            return Ok("ignored");
        };
        match reply.partstat.as_str() {
            "ACCEPTED" => accept(&row, (home.sphere_id, &origin), email, account.as_ref()).await,
            "DECLINED" => decline(&row, email, account.as_ref()).await,
            _ => Ok("ignored"),
        }
    })
    .await
}

async fn invitee_status(encounter_id: i64, email: &str) -> laravel::Result<Option<String>> {
    db::query!(
        "SELECT status FROM encounter_invitee WHERE encounter_id = {encounter_id} AND LOWER(email) = {email}
          ORDER BY id LIMIT 1"
    )
    .scalar()
    .await
}

async fn signed_up(encounter_id: i64, user_id: i64) -> laravel::Result<bool> {
    let count =
        db::query!("SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}")
            .scalar::<i64>()
            .await?;
    Ok(count.unwrap_or(0) > 0)
}

async fn set_status(encounter_id: i64, email: &str, status: &str) -> laravel::Result<u64> {
    db::query!(
        "UPDATE encounter_invitee SET status = {status}
          WHERE encounter_id = {encounter_id} AND LOWER(email) = {email} AND status <> 'removed'"
    )
    .update()
    .await
}

/// Django's `_accept`: only an invitee still on the list may accept; one already holding a
/// spot, or the creator, changes nothing.
async fn accept(
    row: &EncounterRow,
    (sphere_id, origin): (i64, &str),
    email: &str,
    account: Option<&Account>,
) -> laravel::Result<&'static str> {
    let encounter_id = row.id;
    if let Some(account) = account
        && (account.id == row.creator_id || signed_up(encounter_id, account.id).await?)
    {
        return Ok("ignored");
    }
    let status = invitee_status(encounter_id, email).await?;
    if !matches!(status.as_deref(), Some("invited" | "declined")) {
        return Ok("ignored");
    }
    if row.max_participants == 0 || taken(encounter_id).await? < row.max_participants {
        if let Some(account) = account {
            let (user_id, now) = (account.id, crate::http::context::stored(laravel::now().timestamp()));
            db::query!(
                "INSERT INTO encounter_rsvp (creation_time, encounter_id, user_id) VALUES ({now}, {encounter_id}, {user_id})"
            )
            .insert()
            .await?;
            crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await?;
        }
        set_status(encounter_id, email, "accepted").await?;
        return Ok("accepted");
    }
    let guest = account.map_or_else(
        || Guest {
            partstat: "NEEDS-ACTION",
            ..encounter_mail::guest_for("", email, true)
        },
        |account| encounter_mail::guest_for(&account.name, email, true),
    );
    let calendar = calendar_encounter(row, sphere_id);
    let sender = encounter_mail::sender(&calendar, origin.to_owned()).await?;
    if encounter_mail::send((&calendar, Reason::Full, &[guest]), &sender, laravel::now().timestamp())
        .await?
        .is_err()
    {
        tracing::error!(encounter_id, "an uncharged encounter mail was refused a budget");
    }
    Ok("full")
}

/// Django's `_decline` through `EncounterGuests.release`.
async fn decline(row: &EncounterRow, email: &str, account: Option<&Account>) -> laravel::Result<&'static str> {
    let encounter_id = row.id;
    let left = match account {
        Some(account) if signed_up(encounter_id, account.id).await? => {
            let user_id = account.id;
            db::query!("DELETE FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}")
                .delete()
                .await?;
            crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await?;
            true
        }
        _ => false,
    };
    let declined = set_status(encounter_id, email, "declined").await? > 0;
    Ok(if left || declined { "declined" } else { "ignored" })
}

#[cfg(test)]
mod checks {
    use super::*;

    #[test]
    fn a_quoted_name_keeps_its_colon_and_the_answer_is_read() {
        let text = "BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nUID:ABC@ludamus\r\n\
                    ATTENDEE;CN=\"Doe: Jane; MD\";PARTSTAT=accepted:MAILTO:Jane@Example.com\r\nEND:VEVENT\r\n";
        assert_eq!(
            parse_reply(text),
            Some(CalendarReply {
                uid: "ABC@ludamus".to_owned(),
                attendee_email: "jane@example.com".to_owned(),
                partstat: "ACCEPTED".to_owned(),
            })
        );
    }

    #[test]
    fn a_request_or_an_unknown_answer_is_no_reply() {
        let request = "METHOD:REQUEST\r\nUID:ABC@ludamus\r\nATTENDEE;PARTSTAT=ACCEPTED:mailto:a@b.c\r\n";
        assert_eq!(parse_reply(request), None);
        let unknown = "METHOD:REPLY\r\nUID:ABC@ludamus\r\nATTENDEE;PARTSTAT=MAYBE:mailto:a@b.c\r\n";
        assert_eq!(parse_reply(unknown), None);
    }
}
