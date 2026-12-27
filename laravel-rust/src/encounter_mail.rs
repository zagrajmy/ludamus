//! Django's `EncounterGuests.send` and `DjangoEncounterInviteMailer`: each change to an
//! encounter mails the guests it touches an iTIP message (a `text/calendar` part beside the
//! text) with the encounter's UID, so their calendar entry follows it. A REQUEST adds or updates
//! the entry; a CANCEL removes it.
//!
//! Each message speaks its guest's language: their account's, else English. With
//! `ENCOUNTER_REPLY_EMAIL` set, the organizer address is a per-guest signed one there, so a
//! calendar's answer comes back as a reply the app can trust.

use std::collections::HashMap;

use laravel::db;
use laravel::time::{SignedDuration, Timestamp};

use crate::http::context::{Locale, stored};
use crate::ics;
use crate::jobs::{self, Calendar, Mail};

const PRODID: &str = "-//Zagrajmy//Ludamus//PL";
const REPLY_HMAC_NAMESPACE: &str = "ludamus.encounter-reply";
const TOKEN_BYTES: usize = 10;
/// Django's `CALENDAR_MAILS_PER_CREATOR_PER_DAY` and the allowance of an account under a week old.
const CALENDAR_MAILS_PER_CREATOR_PER_DAY: i64 = 500;
const CALENDAR_MAILS_PER_NEW_CREATOR_PER_DAY: i64 = 100;
const NEW_CREATOR_AGE_HOURS: i64 = 7 * 24;
const INVITEE_WINDOW_HOURS: i64 = 24;

/// Why the guests are mailed (Django's `EncounterInviteReason`, the ones this server causes).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Reason {
    Created,
    Invited,
    Joined,
    Changed,
    Left,
    Uninvited,
    Deleted,
    Full,
}

impl Reason {
    const fn method(self) -> &'static str {
        match self {
            Self::Created | Self::Invited | Self::Joined | Self::Changed => "REQUEST",
            Self::Left | Self::Uninvited | Self::Deleted | Self::Full => "CANCEL",
        }
    }

    /// What a creator mails invitees on their own initiative counts against their day.
    const fn charged(self) -> bool {
        matches!(self, Self::Invited | Self::Changed)
    }

    const fn name(self) -> &'static str {
        match self {
            Self::Created => "created",
            Self::Invited => "invited",
            Self::Joined => "joined",
            Self::Changed => "changed",
            Self::Left => "left",
            Self::Uninvited => "uninvited",
            Self::Deleted => "deleted",
            Self::Full => "full",
        }
    }
}

/// One person who holds the encounter in their calendar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Guest {
    pub(crate) email: String,
    pub(crate) name: String,
    pub(crate) partstat: &'static str,
    pub(crate) invited_only: bool,
    pub(crate) asks_reply: bool,
}

/// Django's `guest_for`: an account, accepted.
#[must_use]
pub(crate) fn guest_for(name: &str, email: &str, asks_reply: bool) -> Guest {
    Guest {
        email: email.to_lowercase(),
        name: name.to_owned(),
        partstat: "ACCEPTED",
        invited_only: false,
        asks_reply,
    }
}

/// What the message says about the encounter.
#[derive(Debug, Clone)]
pub(crate) struct Encounter {
    pub(crate) id: i64,
    pub(crate) share_code: String,
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) place: String,
    pub(crate) start: Timestamp,
    pub(crate) end: Timestamp,
    pub(crate) creator_id: i64,
    pub(crate) sphere_id: i64,
}

/// Who sends, and where links point.
#[derive(Debug, Clone)]
pub(crate) struct Sender {
    pub(crate) organizer_name: String,
    pub(crate) origin: String,
    /// `ENCOUNTER_REPLY_EMAIL`, or empty.
    pub(crate) reply_email: String,
    /// The bare address of `DEFAULT_FROM_EMAIL`.
    pub(crate) from_email: String,
    pub(crate) secret: String,
}

/// The creator went past their day's calendar mail allowance; nothing was counted or queued.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct OverBudget;

/// A parameter value cannot carry a DQUOTE or a line break, even escaped (RFC 5545 §3.1).
fn param_text(text: &str) -> String {
    format!("\"{}\"", text.replace('"', "'").replace(['\r', '\n'], " "))
}

/// Django's `ics_document` with an invite: the encounter as an iTIP message.
fn ics(encounter: &Encounter, url: &str, invite: &Invite<'_>, now: Timestamp) -> String {
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_owned(),
        "VERSION:2.0".to_owned(),
        format!("PRODID:{PRODID}"),
        format!("METHOD:{}", invite.reason.method()),
        "BEGIN:VEVENT".to_owned(),
        format!("UID:{}@ludamus", encounter.share_code),
        format!("DTSTAMP:{}", ics::utc(now)),
        format!("DTSTART:{}", ics::utc(encounter.start)),
        format!("DTEND:{}", ics::utc(encounter.end)),
        format!("SUMMARY:{}", ics::escape(&encounter.title)),
    ];
    if !encounter.place.is_empty() {
        lines.push(format!("LOCATION:{}", ics::escape(&encounter.place)));
    }
    if !encounter.description.is_empty() {
        lines.push(format!("DESCRIPTION:{}", ics::escape(&encounter.description)));
    }
    lines.push(format!("URL:{url}"));
    let guest = invite.guest;
    let status = if invite.reason.method() == "CANCEL" {
        "CANCELLED"
    } else {
        "CONFIRMED"
    };
    let attendee = if guest.name.is_empty() {
        &guest.email
    } else {
        &guest.name
    };
    let rsvp = if guest.asks_reply && !invite.sender.reply_email.is_empty() {
        "TRUE"
    } else {
        "FALSE"
    };
    lines.extend([
        format!("SEQUENCE:{}", invite.sequence),
        format!("STATUS:{status}"),
        format!(
            "ORGANIZER;CN={}:mailto:{}",
            param_text(&invite.sender.organizer_name),
            organizer_email(invite.sender, &encounter.share_code, &guest.email),
        ),
        format!(
            "ATTENDEE;CN={};ROLE=REQ-PARTICIPANT;PARTSTAT={};RSVP={rsvp}:mailto:{}",
            param_text(attendee),
            guest.partstat,
            guest.email,
        ),
        "END:VEVENT".to_owned(),
        "END:VCALENDAR".to_owned(),
    ]);
    lines
        .iter()
        .map(|line| ics::fold(line))
        .collect::<Vec<_>>()
        .join("\r\n")
        + "\r\n"
}

/// RFC 4648 base32, lowercase, unpadded for a whole number of 5-byte groups.
fn base32_lower(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
    let mut out = String::new();
    let (mut buffer, mut bits) = (0_u32, 0_u32);
    for byte in bytes {
        buffer = (buffer << 8) | u32::from(*byte);
        bits = bits.saturating_add(8);
        while bits >= 5 {
            bits = bits.saturating_sub(5);
            let index = usize::try_from((buffer >> bits) & 31).unwrap_or(0);
            out.extend(ALPHABET.get(index).map(|letter| char::from(*letter)));
        }
    }
    out
}

/// Django's `SignedReplyAddress.address_for`, or `DEFAULT_FROM_EMAIL`'s address without one.
fn organizer_email(sender: &Sender, share_code: &str, attendee_email: &str) -> String {
    let Some((local, domain)) = sender.reply_email.split_once('@') else {
        return sender.from_email.clone();
    };
    format!(
        "{local}+{}@{domain}",
        reply_token(share_code, attendee_email, &sender.secret)
    )
}

/// Django's `_token`: the per-guest part of the organizer address.
#[must_use]
pub(crate) fn reply_token(share_code: &str, attendee_email: &str, secret: &str) -> String {
    let value = format!("{share_code}@ludamus\n{}", attendee_email.to_lowercase());
    let digest = crate::django_session::salted_hmac(REPLY_HMAC_NAMESPACE, value.as_bytes(), secret).unwrap_or_default();
    base32_lower(digest.get(..TOKEN_BYTES).unwrap_or_default())
}

struct Invite<'a> {
    reason: Reason,
    guest: &'a Guest,
    sequence: i64,
    sender: &'a Sender,
}

/// Django's `_subject`, `_lead` and `_body`.
fn copy(locale: Locale, encounter: &Encounter, invite: &Invite<'_>, url: &str) -> (String, String) {
    let title = encounter.title.as_str();
    let named = |text: String| {
        text.replace("%(title)s", title)
            .replace("%(organizer)s", &invite.sender.organizer_name)
    };
    let subject = named(match invite.reason {
        Reason::Created | Reason::Invited | Reason::Joined => locale.t("Invitation: %(title)s"),
        Reason::Changed => locale.t("Updated: %(title)s"),
        Reason::Left | Reason::Uninvited | Reason::Deleted | Reason::Full => locale.t("Cancelled: %(title)s"),
    });
    let lead = named(match invite.reason {
        Reason::Created => locale.t("Your encounter %(title)s is in your calendar."),
        Reason::Invited => locale
            .t("%(organizer)s invites you to %(title)s. Accept in your calendar or sign up on the encounter page."),
        Reason::Joined => locale.t("You signed up for %(title)s."),
        Reason::Changed => locale.t("%(organizer)s changed %(title)s."),
        Reason::Left => locale.t("You are no longer signed up for %(title)s."),
        Reason::Uninvited => locale.t("You are no longer invited to %(title)s."),
        Reason::Deleted => locale.t("%(organizer)s cancelled %(title)s."),
        Reason::Full => locale.t("%(title)s is full, so your acceptance could not be saved."),
    });
    let mut lines = vec![
        lead,
        String::new(),
        crate::http::handlers::offers::deadline_label(locale, encounter.start),
    ];
    if !encounter.place.is_empty() {
        lines.push(encounter.place.clone());
    }
    if invite.reason != Reason::Deleted {
        lines.extend([String::new(), url.to_owned()]);
    }
    (subject, lines.join("\n"))
}

/// The one message for `guest`, in `locale`.
pub(crate) fn message(
    locale: Locale,
    (encounter, reason, guest): (&Encounter, Reason, &Guest),
    sender: &Sender,
    now: Timestamp,
) -> Mail {
    let url = format!("{}/e/{}/", sender.origin, encounter.share_code);
    let invite = Invite {
        reason,
        guest,
        sequence: now.as_second(),
        sender,
    };
    let (subject, body) = copy(locale, encounter, &invite, &url);
    let mut mail = Mail::new(guest.email.clone(), subject, body);
    mail.calendar = Some(Calendar {
        method: reason.method().to_owned(),
        ics: ics(encounter, &url, &invite, now),
    });
    mail
}

#[derive(db::FromRow)]
struct Person {
    name: String,
    email: String,
}

#[derive(db::FromRow)]
struct InviteeRow {
    email: String,
    status: String,
}

#[derive(db::FromRow)]
struct Language {
    email: String,
    language: String,
}

/// Keep each query below the parameter limit, even for older encounters beyond the form's cap.
async fn invitee_names(addresses: &[String]) -> laravel::Result<HashMap<String, String>> {
    let mut names = HashMap::new();
    for emails in addresses.chunks(500) {
        // NOTE: Match the partial index predicate exactly for SQLite.
        let people: Vec<Person> = db::query!(
            "SELECT LOWER(email) AS email, name FROM \"user\"
              WHERE NOT (email = '') AND LOWER(email) IN ({...emails}) ORDER BY id"
        )
        .select_as()
        .await?;
        for person in people {
            names.entry(person.email).or_insert(person.name);
        }
    }
    Ok(names)
}

/// Django's `EncounterGuests.guests`: the creator, everyone signed up, and every invitee who
/// has not declined, once per address.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn guests(encounter: &Encounter) -> laravel::Result<Vec<Guest>> {
    let (id, creator_id) = (encounter.id, encounter.creator_id);
    let mut by_email: Vec<Guest> = Vec::new();
    let add = |guest: Guest, list: &mut Vec<Guest>| {
        if !guest.email.is_empty() && !list.iter().any(|known| known.email == guest.email) {
            list.push(guest);
        }
    };
    let creator: Option<Person> = db::query!("SELECT name, email FROM \"user\" WHERE id = {creator_id}")
        .select_one_as()
        .await?;
    if let Some(creator) = creator {
        add(guest_for(&creator.name, &creator.email, false), &mut by_email);
    }
    let members: Vec<Person> = db::query!(
        "SELECT u.name AS name, u.email AS email FROM encounter_rsvp r JOIN \"user\" u ON u.id = r.user_id
          WHERE r.encounter_id = {id} ORDER BY r.id"
    )
    .select_as()
    .await?;
    for member in members {
        add(guest_for(&member.name, &member.email, true), &mut by_email);
    }
    let invitees: Vec<InviteeRow> = db::query!(
        "SELECT email, status FROM encounter_invitee
          WHERE encounter_id = {id} AND status IN ('invited', 'accepted') ORDER BY id"
    )
    .select_as()
    .await?;
    let addresses: Vec<String> = invitees.iter().map(|invitee| invitee.email.to_lowercase()).collect();
    let mut names = invitee_names(&addresses).await?;
    for (invitee, email) in invitees.into_iter().zip(addresses) {
        add(
            Guest {
                name: names.remove(&email).unwrap_or_default(),
                email,
                partstat: if invitee.status == "accepted" {
                    "ACCEPTED"
                } else {
                    "NEEDS-ACTION"
                },
                invited_only: true,
                asks_reply: true,
            },
            &mut by_email,
        );
    }
    Ok(by_email)
}

/// Django's `address_languages`: fetch account languages in batches within SQLite's bind limit.
async fn guest_languages(guests: &[Guest]) -> laravel::Result<HashMap<String, Locale>> {
    let addresses: Vec<&str> = guests
        .iter()
        .map(|guest| guest.email.as_str())
        .filter(|email| !email.is_empty())
        .collect();
    let mut languages = HashMap::new();
    for emails in addresses.chunks(500) {
        // NOTE: SQLite uses the partial email index when its predicate matches exactly.
        let rows: Vec<Language> = db::query!(
            "SELECT LOWER(email) AS email, language FROM \"user\"
              WHERE NOT (email = '') AND LOWER(email) IN ({...emails}) ORDER BY id"
        )
        .select_as()
        .await?;
        for row in rows {
            let locale = if row.language == "pl" { Locale::Pl } else { Locale::En };
            languages.entry(row.email).or_insert(locale);
        }
    }
    Ok(languages)
}

/// Django's `_charge`: invitee messages count against the creator's last day.
async fn charge(creator_id: i64, count: i64, now: Timestamp) -> laravel::Result<Result<(), OverBudget>> {
    if count == 0 {
        return Ok(Ok(()));
    }
    let since = stored(
        now.checked_sub(SignedDuration::from_hours(INVITEE_WINDOW_HOURS))
            .unwrap_or(now),
    );
    let spent = db::query!(
        "SELECT COALESCE(SUM(count), 0) FROM encounter_invite_mailing
          WHERE creator_id = {creator_id} AND creation_time >= {since}"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    let week_ago = stored(
        now.checked_sub(SignedDuration::from_hours(NEW_CREATOR_AGE_HOURS))
            .unwrap_or(now),
    );
    let new = db::query!("SELECT COUNT(*) FROM \"user\" WHERE id = {creator_id} AND date_joined > {week_ago}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0)
        > 0;
    let budget = if new {
        CALENDAR_MAILS_PER_NEW_CREATOR_PER_DAY
    } else {
        CALENDAR_MAILS_PER_CREATOR_PER_DAY
    };
    if spent.saturating_add(count) > budget {
        tracing::warn!(
            creator_id,
            spent,
            count,
            budget,
            "creator hit the daily calendar mail budget"
        );
        return Ok(Err(OverBudget));
    }
    let at = stored(now);
    db::query!(
        "INSERT INTO encounter_invite_mailing (count, creation_time, creator_id) VALUES ({count}, {at}, {creator_id})"
    )
    .insert()
    .await?;
    Ok(Ok(()))
}

/// Queues one message per guest with an address, in the surrounding transaction.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn send(
    (encounter, reason, guests): (&Encounter, Reason, &[Guest]),
    sender: &Sender,
    now: Timestamp,
) -> laravel::Result<Result<(), OverBudget>> {
    if guests.is_empty() {
        return Ok(Ok(()));
    }
    if reason.charged() {
        let count = i64::try_from(guests.iter().filter(|guest| guest.invited_only).count()).unwrap_or(i64::MAX);
        if let Err(over) = charge(encounter.creator_id, count, now).await? {
            return Ok(Err(over));
        }
    }
    let languages = guest_languages(guests).await?;
    let mut mails = Vec::new();
    for guest in guests.iter().filter(|guest| !guest.email.is_empty()) {
        let locale = languages.get(&guest.email).copied().unwrap_or(Locale::En);
        mails.push(message(locale, (encounter, reason, guest), sender, now));
    }
    let sent = mails.len();
    jobs::enqueue_mails(mails, now).await?;
    crate::note!(
        encounter_id = encounter.id,
        sphere_id = encounter.sphere_id,
        reason = reason.name(),
        sent,
        "encounter calendar mails queued"
    );
    Ok(Ok(()))
}

/// The sender for an encounter: its creator's name (else the sphere's) and the configured
/// addresses.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn sender(encounter: &Encounter, origin: String) -> laravel::Result<Sender> {
    let (creator_id, sphere_id) = (encounter.creator_id, encounter.sphere_id);
    let creator: Option<String> = db::query!("SELECT name FROM \"user\" WHERE id = {creator_id}")
        .scalar()
        .await?;
    let organizer_name = match creator.filter(|name| !name.is_empty()) {
        Some(name) => name,
        None => db::query!("SELECT name FROM sphere WHERE id = {sphere_id}")
            .scalar::<String>()
            .await?
            .unwrap_or_default(),
    };
    let from_email = laravel::config().get::<laravel::config::mail::Mail>().map_or_else(
        || "noreply@zagrajmy.net".to_owned(),
        |mail| mail.from.email().to_owned(),
    );
    Ok(Sender {
        organizer_name,
        origin,
        reply_email: crate::deployment::settings().encounter_reply_email.trim().to_owned(),
        from_email,
        secret: laravel::config()
            .section::<crate::django_session::Django>()
            .secret_key
            .clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reply_token_is_djangos() {
        let sender = Sender {
            organizer_name: String::new(),
            origin: String::new(),
            reply_email: "rsvp@zagrajmy.net".to_owned(),
            from_email: String::new(),
            secret: "mail-test-secret".to_owned(),
        };
        assert_eq!(
            organizer_email(&sender, "ABCDEFGH", "Gracz@example.com"),
            "rsvp+zuehrey3oguum4kn@zagrajmy.net"
        );
    }
}
