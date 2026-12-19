//! Django's `ListingEditPageView` and `ListingService.update`: the author edits their listing
//! of this sphere. An edit that changes the listing rings each responder still waiting, in the
//! bell only (Django's `notify_listing_changed`).

use std::collections::BTreeSet;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::board::{
    BOARD_URL, Cleaned, ListingInput, ListingRow, OPEN_FOR_DAYS, clean, contact_channels, contact_choices,
    contact_missing, contact_name, discard_header, gate, led_parties, read, sign_in, tag_categories, tag_ids,
};
use crate::http::handlers::board_responses::waiting_user_ids;
use crate::http::handlers::offers;
use crate::http::handlers::panel_event_settings::media_url;
use crate::http::shell::{set_title, shell};
use crate::jobs::{NOTIFICATION_TITLE_MAX_LENGTH, root_origin};
use crate::write;

/// The listing form's values as the author left them, for the edit page.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ListingFormValues {
    action: String,
    cancel_url: String,
    seeking: String,
    title: String,
    what: String,
    description: String,
    starts_at: String,
    when_text: String,
    medium: String,
    place: String,
    seats: String,
    contact: String,
    tags: Vec<String>,
    // The party shown on the listing, or "" for none.
    party: String,
    // The stored header image's URL and the name it was uploaded under; "" for none.
    header_image_url: String,
    header_image_name: String,
}

/// The author's own listing of this sphere, or `None`.
async fn authored(context: &Context, id: i64, author_id: i64) -> laravel::Result<Option<ListingRow>> {
    Ok(read(context.sphere.id, id)
        .await?
        .filter(|listing| listing.author_id == author_id))
}

#[derive(db::FromRow)]
struct Picked {
    tag_id: i64,
}

async fn picked_tags(listing_id: i64) -> laravel::Result<BTreeSet<i64>> {
    let rows: Vec<Picked> =
        db::query!("SELECT tag_id FROM listing_picked_tags WHERE listing_id = {listing_id} ORDER BY tag_id")
            .select_as()
            .await?;
    Ok(rows.into_iter().map(|row| row.tag_id).collect())
}

pub(crate) async fn edit(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(sign_in(&context));
    };
    let Some(listing) = authored(&context, id, viewer.id).await? else {
        return Err(laravel::abort(404));
    };
    let values = ListingFormValues {
        action: format!("{BOARD_URL}{id}/edit/"),
        cancel_url: format!("{BOARD_URL}{id}/"),
        starts_at: listing
            .starts_at
            .as_ref()
            .map_or_default(|start| context.local_input(start)),
        seats: listing.seats.map_or_default(|seats| seats.to_string()),
        tags: picked_tags(id).await?.iter().map(ToString::to_string).collect(),
        party: listing.party_id.map_or_default(|party| party.to_string()),
        header_image_url: media_url(&listing.header_image).unwrap_or_default(),
        header_image_name: listing.header_image_original_name,
        seeking: listing.seeking,
        title: listing.title,
        what: listing.what,
        description: listing.description,
        when_text: listing.when_text,
        medium: listing.medium,
        place: listing.place,
        contact: listing.contact,
    };
    let channels = contact_channels(viewer.id).await?;
    let contacts = contact_choices(&context, &channels);
    let tag_categories = tag_categories().await?;
    let parties = led_parties(&context, viewer.id).await?;
    set_title(&context, &context.locale.t("Edit listing"), false);
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Board/Create",
        props! { shell, contacts, tagCategories => tag_categories, hasContact => !channels.is_empty(), parties, openForDays => OPEN_FOR_DAYS, values => Some(values) },
    )
    .into_response())
}

/// Django's `_changes`: any field the form writes, or the set of tags, differs.
fn changes(before: &ListingRow, before_tags: &BTreeSet<i64>, after: &Cleaned) -> bool {
    let instant = |stamp: Option<&crate::stamp::Stamp>| stamp.and_then(crate::stamp::Stamp::timestamp);
    before.seeking != after.seeking
        || before.title != after.title
        || before.what != after.what
        || before.description != after.description
        || before.seats != after.seats
        || before.medium != after.medium
        || before.place != after.place
        || instant(before.starts_at.as_ref()) != instant(after.starts_at.as_ref())
        || before.when_text != after.when_text
        || before.contact != after.contact
        || before.party_id != after.party_id
        || *before_tags != after.tags.iter().copied().collect::<BTreeSet<i64>>()
}

pub(crate) async fn update(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(sign_in(&context));
    };
    let author_id = viewer.id;
    let Some(before) = authored(&context, id, author_id).await? else {
        return Err(laravel::abort(404));
    };
    let input: ListingInput = request.validate().await?;
    let led = led_parties(&context, author_id).await?;
    let listing = clean(&context, &input, (&tag_ids().await?, &led)).await??;
    if before.status != "draft" {
        let channels = contact_channels(author_id).await?;
        if !channels.iter().any(|contact| contact_name(*contact) == listing.contact) {
            discard_header(&listing).await;
            let mut errors = InvalidInput::new();
            errors.add("contact", contact_missing(&context, listing.contact));
            return Err(errors.into());
        }
    }
    let before_tags = picked_tags(id).await?;
    let changed = changes(&before, &before_tags, &listing);
    let sphere_id = context.sphere.id;
    let replaces_header = listing.header.is_some();
    let (header_image, header_name) = listing.header.clone().unwrap_or_default();
    let rung = write::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE listing SET seeking = {listing.seeking}, title = {listing.title}, what = {listing.what},
                    description = {listing.description}, seats = {listing.seats}, medium = {listing.medium},
                    place = {listing.place}, starts_at = {listing.starts_at}, when_text = {listing.when_text},
                    contact = {listing.contact}, party_id = {listing.party_id},
                    header_image = CASE WHEN {replaces_header} THEN {header_image} ELSE header_image END,
                    header_image_original_name = CASE WHEN {replaces_header} THEN {header_name}
                                                      ELSE header_image_original_name END
              WHERE id = {id} AND author_id = {author_id} AND sphere_id = {sphere_id}"
        )
        .update()
        .await?;
        db::query!(tx, "DELETE FROM listing_picked_tags WHERE listing_id = {id}")
            .delete()
            .await?;
        for tag_id in &listing.tags {
            db::query!(
                tx,
                "INSERT INTO listing_picked_tags (listing_id, tag_id) VALUES ({id}, {tag_id})"
            )
            .insert()
            .await?;
        }
        if !changed {
            return Ok(0);
        }
        ring_waiting(id, &listing.title).await
    })
    .await?;
    // Django's `save_replacing_files`: the replaced blob goes once the row no longer names it.
    if replaces_header && !before.header_image.is_empty() && before.header_image != header_image {
        crate::uploads::delete(&before.header_image).await;
    }
    crate::note!(listing = id, author = author_id, changed, rung, "listing updated");
    inertia::flash("success", context.locale.t("Listing updated."))?;
    Ok(Redirect::to(format!("{BOARD_URL}{id}/")).into_response())
}

/// Django's `notify_listing_changed` for each responder still waiting, in the surrounding
/// transaction.
async fn ring_waiting(listing_id: i64, title: &str) -> laravel::Result<usize> {
    let waiting = waiting_user_ids(listing_id).await?;
    let url = format!("{}{BOARD_URL}{listing_id}/", root_origin().await?);
    let payload = serde_json::json!({ "listing_id": listing_id }).to_string();
    let payload = crate::dialect::JsonText(&payload);
    let at = crate::http::context::stored(laravel::now().timestamp());
    for user_id in &waiting {
        let locale = offers::language(*user_id).await?;
        let heading: String = locale
            .t("%(listing)s has changed")
            .replace("%(listing)s", title)
            .chars()
            .take(NOTIFICATION_TITLE_MAX_LENGTH)
            .collect();
        let body = locale.t("The author edited the listing you responded to.");
        db::query!(
            "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
             VALUES ('listing_changed', {heading}, {body}, {url}, {payload}, {at}, NULL, {user_id})"
        )
        .insert()
        .await?;
    }
    Ok(waiting.len())
}
