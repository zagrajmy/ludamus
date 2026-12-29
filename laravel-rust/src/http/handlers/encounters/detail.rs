//! The encounter's page: people, invitees and the link preview.

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::avatar::pictures;
use crate::http::context::{Context, parse_stored};
use crate::http::handlers::encounters::calendar::calendar_links;
use crate::http::handlers::encounters::{EncounterRow, encounter, taken};
use crate::http::shell::{Preview, display_name, page_title, set_preview, set_title, shell, summary};
use crate::percent;
use crate::{markdown, uploads};

/// The organizer's invitee list; nobody else sees the addresses.
pub(super) async fn invitees_for(standing: Standing, encounter_id: i64) -> laravel::Result<Vec<EncounterInvitee>> {
    if !matches!(standing, Standing::Creator) {
        return Ok(Vec::new());
    }
    let rows: Vec<InviteeRow> = db::query!(
        "SELECT email, status FROM encounter_invitee
              WHERE encounter_id = {encounter_id} AND status <> 'removed' ORDER BY email"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|invitee| EncounterInvitee {
            status: match invitee.status.as_str() {
                "accepted" => InviteeStatus::Accepted,
                "declined" => InviteeStatus::Declined,
                _ => InviteeStatus::Invited,
            },
            email: invitee.email,
        })
        .collect())
}

/// Django's `copy_lines`: the filled-in lines of the "Copy info" text.
pub(super) fn share_info(row: &EncounterRow, when: &str, share_url: &str) -> String {
    [
        row.title.as_str(),
        row.game.as_str(),
        when,
        row.place.as_str(),
        share_url,
    ]
    .into_iter()
    .filter(|line| !line.is_empty())
    .collect::<Vec<_>>()
    .join("\n")
}

#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct EncounterPerson {
    pub(super) name: String,
    avatar: Option<String>,
}

/// Where the viewer stands with an encounter: its organizer outranks a signup.
#[derive(Serialize, TS, Clone, Copy)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EncounterStanding")]
pub(crate) enum Standing {
    Guest,
    Visitor,
    Attendee,
    Creator,
}

/// Where an invited address stands (Django's `InviteeStatus`).
#[derive(Serialize, TS, Clone, Copy)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "InviteeStatus")]
pub(crate) enum InviteeStatus {
    Invited,
    Accepted,
    Declined,
}

/// One invited address, shown to the organizer only.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EncounterInvitee {
    pub(super) email: String,
    status: InviteeStatus,
}

#[derive(db::FromRow)]
pub(super) struct InviteeRow {
    pub(super) email: String,
    status: String,
}

/// The detail page (Django's `encounter/detail.html`).
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EncounterDetail {
    pub(super) title: String,
    pub(super) game: String,
    pub(super) place: String,
    when: String,
    start_iso: String,
    // Django's countdown `data-start-time`: the start as an instant a browser parses.
    start_utc: String,
    pub(super) is_public: bool,
    pub(super) header_image_url: Option<String>,
    description_html: String,
    pub(super) creator: EncounterPerson,
    // Django's `creator.discord_username` under "Organized by"; empty when they gave none.
    creator_discord: String,
    attendees: Vec<EncounterPerson>,
    rsvp_count: i64,
    pub(super) max_participants: i64,
    spots_remaining: i64,
    is_full: bool,
    standing: Standing,
    share_url: String,
    // The organizer's "Copy info": title, game, start, place and link, one per line.
    share_info: String,
    qr_url: String,
    edit_url: String,
    delete_url: String,
    pub(super) invitees: Vec<EncounterInvitee>,
    rsvp_url: String,
    cancel_url: String,
    ics_url: String,
    google_url: String,
    outlook_url: String,
    login_url: String,
}

#[derive(db::FromRow)]
pub(super) struct AttendeeRow {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) email: String,
}

pub(super) fn person(name: &str, email: &str, avatar: Option<&String>) -> EncounterPerson {
    EncounterPerson {
        name: display_name(name, email),
        avatar: avatar.cloned(),
    }
}

/// Django's `format_datetime_range`, or the start's `DATE_FORMAT, TIME_FORMAT` when there is no end.
pub(super) fn when(context: &Context, row: &EncounterRow) -> String {
    let locale = context.locale;
    let Some(start) = context.local(&row.start_time) else {
        return String::new();
    };
    row.end_time.as_deref().and_then(|end| context.local(end)).map_or_else(
        || {
            format!(
                "{}, {}",
                crate::dates::render(locale, &start, crate::dates::date_format(locale)),
                crate::dates::render(locale, &start, crate::dates::time_format(locale)),
            )
        },
        |end| {
            let now = context.now.to_zoned_datetime(context.zone.clone());
            crate::dates::range_label(locale, &start, &end, &now)
        },
    )
}

/// Django's `start_time|date:"DATETIME_FORMAT"`, the time line of the "Copy info" text.
pub(super) fn share_when(context: &Context, row: &EncounterRow) -> String {
    context.local(&row.start_time).map_or_else(String::new, |start| {
        crate::dates::render(context.locale, &start, crate::dates::datetime_format(context.locale))
    })
}

/// Where the viewer stands with the encounter: its organizer outranks a signup.
pub(super) async fn standing_of(context: &Context, row: &EncounterRow) -> laravel::Result<Standing> {
    let Some(user_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(Standing::Guest);
    };
    if user_id == row.creator_id {
        return Ok(Standing::Creator);
    }
    let encounter_id = row.id;
    let signed_up =
        db::query!("SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
    Ok(if signed_up > 0 {
        Standing::Attendee
    } else {
        Standing::Visitor
    })
}

pub(crate) async fn show(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let encounter_id = row.id;
    let attendees: Vec<AttendeeRow> = db::query!(
        "SELECT u.id AS id, u.name AS name, u.email AS email FROM encounter_rsvp r JOIN \"user\" u ON u.id = r.user_id
          WHERE r.encounter_id = {encounter_id} ORDER BY r.creation_time, r.id"
    )
    .select_as()
    .await?;
    let shown: Vec<i64> = attendees
        .iter()
        .map(|attendee| attendee.id)
        .chain([row.creator_id])
        .collect();
    let pictures = pictures(&shown).await?;
    let standing = standing_of(&context, &row).await?;
    let spots_remaining = if row.max_participants > 0 {
        let taken = taken(encounter_id).await?;
        row.max_participants.saturating_sub(taken).max(0)
    } else {
        0
    };
    let share_url = format!("{}/e/{}/", context.sphere_origin(), row.share_code);
    let (google_url, outlook_url) = calendar_links(&row, &share_url);
    let when = when(&context, &row);
    set_title(&context, &row.title, true);
    set_encounter_preview(&context, &row);
    let shell = shell(&context).await?;
    let encounter = EncounterDetail {
        creator_discord: discord_username(row.creator_id).await?,
        share_info: share_info(&row, &share_when(&context, &row), &share_url),
        qr_url: format!("/e/{}/qr.svg", row.share_code),
        edit_url: format!("/encounters/{}/edit/", row.id),
        delete_url: format!("/encounters/{}/do/delete", row.id),
        invitees: invitees_for(standing, encounter_id).await?,
        description_html: if row.description.is_empty() {
            String::new()
        } else {
            markdown::to_html(&row.description)
        },
        creator: person(&row.creator_name, &row.creator_email, pictures.get(&row.creator_id)),
        rsvp_count: i64::try_from(attendees.len()).unwrap_or(i64::MAX),
        attendees: attendees
            .iter()
            .map(|attendee| person(&attendee.name, &attendee.email, pictures.get(&attendee.id)))
            .collect(),
        is_full: row.max_participants > 0 && spots_remaining == 0,
        spots_remaining,
        max_participants: row.max_participants,
        standing,
        rsvp_url: format!("/encounters/{}/do/rsvp", row.share_code),
        cancel_url: format!("/encounters/{}/do/cancel-rsvp", row.share_code),
        ics_url: format!("/e/{}/calendar.ics", row.share_code),
        google_url,
        outlook_url,
        login_url: format!(
            "/crowd/auth0/do/login?next={}",
            percent::path(&format!("/e/{}/", row.share_code))
        ),
        share_url,
        start_iso: context.local(&row.start_time).map_or_default(|start| start.to_string()),
        start_utc: parse_stored(&row.start_time).map_or_default(|start| start.to_string()),
        when,
        is_public: row.is_public,
        header_image_url: (!row.header_image.is_empty()).then(|| uploads::url(&row.header_image)),
        title: row.title,
        game: row.game,
        place: row.place,
    };
    let parley_room = chat_room(encounter_id, &standing).await?;
    Ok(inertia::render("Encounter", props! { shell, encounter, parleyRoom => parley_room }).into_response())
}

pub(super) async fn discord_username(user_id: i64) -> laravel::Result<String> {
    Ok(db::query!("SELECT discord_username FROM \"user\" WHERE id = {user_id}")
        .scalar::<String>()
        .await?
        .unwrap_or_default())
}

/// Django's `encounter_description`: when, where, then the description's opening words.
pub(super) fn preview_description(context: &Context, row: &EncounterRow) -> String {
    let locale = context.locale;
    let mut parts = Vec::new();
    if let Some(start) = context.local(&row.start_time) {
        parts.push(format!(
            "{}, {}",
            crate::dates::render(locale, &start, crate::dates::date_format(locale)),
            crate::dates::render(locale, &start, crate::dates::time_format(locale)),
        ));
    }
    if !row.place.is_empty() {
        parts.push(format!("— {}", row.place));
    }
    let words = summary(&markdown::to_plain_text(&row.description));
    if !words.is_empty() {
        parts.push(format!("| {words}"));
    }
    parts.join(" ")
}

/// Django's `encounter/detail.html` link preview: the description above and the cover.
pub(super) fn set_encounter_preview(context: &Context, row: &EncounterRow) {
    let image = (!row.header_image.is_empty()).then(|| uploads::url(&row.header_image));
    set_preview(
        context,
        &Preview {
            title: &page_title(context, &row.title, true),
            description: &preview_description(context, row),
            image: image.as_deref(),
        },
    );
}

/// Django's `chat_id`: the encounter's chat, for its creator and those signed up.
pub(super) async fn chat_room(encounter_id: i64, standing: &Standing) -> laravel::Result<String> {
    if !matches!(standing, Standing::Creator | Standing::Attendee) {
        return Ok(String::new());
    }
    let chat = db::query!("SELECT id FROM parley_conversation WHERE encounter_id = {encounter_id}")
        .scalar::<i64>()
        .await?;
    Ok(chat.map_or_else(String::new, |chat| format!("conversation:{chat}")))
}
