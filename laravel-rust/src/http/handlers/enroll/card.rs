//! The session card above the enroll form.

use std::collections::HashMap;

use laravel::db;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::feed::placeholder_cover_url;
use crate::http::shell::gravatar;
use crate::seats::SessionRow;

/// Django's session card on the enrollment page: the same facts the event page's dialog
/// shows, so a person decides here with what they saw there.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct EnrollCard {
    cover_url: Option<String>,
    when: Option<String>,
    pub(super) host: String,
    host_avatar: Option<String>,
    has_presenter: bool,
    space: String,
    description_html: String,
    min_age: i64,
}

#[derive(db::FromRow)]
pub(super) struct CardRow {
    cover_image: String,
    event_cover: String,
    placeholders: bool,
    min_age: i64,
    facilitator_name: String,
    presenter_email: Option<String>,
    space_id: Option<i64>,
}

#[derive(db::FromRow)]
pub(super) struct SpaceRow {
    pub(super) id: i64,
    parent_id: Option<i64>,
    pub(super) name: String,
}

pub(super) const DEEPEST_SPACE: usize = 8;

/// Django's `Space.__str__`: the room under its venue and area, outermost first.
pub(super) async fn space_path(event_id: i64, space_id: Option<i64>) -> laravel::Result<String> {
    let Some(space_id) = space_id else {
        return Ok(String::new());
    };
    let spaces: Vec<SpaceRow> = db::query!("SELECT id, parent_id, name FROM space WHERE event_id = {event_id}")
        .select_as()
        .await?;
    let by_id: HashMap<i64, &SpaceRow> = spaces.iter().map(|space| (space.id, space)).collect();
    let mut names = Vec::new();
    let mut at = by_id.get(&space_id).copied();
    while let Some(space) = at
        && names.len() < DEEPEST_SPACE
    {
        names.push(space.name.as_str());
        at = space.parent_id.and_then(|parent| by_id.get(&parent).copied());
    }
    names.reverse();
    Ok(names.join(" > "))
}

pub(super) async fn card(context: &Context, session: &SessionRow) -> laravel::Result<EnrollCard> {
    let session_id = session.id;
    let row: CardRow = db::query!(
        "SELECT s.cover_image AS cover_image, e.cover_image AS event_cover,
                e.use_session_cover_placeholders AS placeholders, s.min_age AS min_age,
                s.facilitator_name AS facilitator_name, u.email AS presenter_email, a.space_id AS space_id
           FROM session s
           JOIN event e ON e.id = s.event_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN \"user\" u ON u.id = s.presenter_id
          WHERE s.id = {session_id}"
    )
    .select_one_as()
    .await?
    .or_abort(404)?;
    let cover_url = if !row.cover_image.is_empty() {
        Some(crate::uploads::url(&row.cover_image))
    } else if row.placeholders {
        Some(placeholder_cover_url(session.id))
    } else if !row.event_cover.is_empty() {
        Some(crate::uploads::url(&row.event_cover))
    } else {
        None
    };
    let when = match (&session.start_time, &session.end_time) {
        (Some(start), Some(end)) => context.local(start).zip(context.local(end)).map(|(start, end)| {
            format!(
                "{} · {}–{}",
                crate::dates::render(context.locale, &start, "l, j E"),
                crate::dates::render(context.locale, &start, "G:i"),
                crate::dates::render(context.locale, &end, "G:i"),
            )
        }),
        _ => None,
    };
    Ok(EnrollCard {
        cover_url,
        when,
        host: if row.facilitator_name.is_empty() {
            session.host.clone()
        } else {
            row.facilitator_name
        },
        host_avatar: row.presenter_email.as_deref().and_then(gravatar),
        has_presenter: session.presenter_id.is_some(),
        space: space_path(session.event_id, row.space_id).await?,
        description_html: if session.description.is_empty() {
            String::new()
        } else {
            crate::markdown::to_html(&session.description)
        },
        min_age: row.min_age,
    })
}
