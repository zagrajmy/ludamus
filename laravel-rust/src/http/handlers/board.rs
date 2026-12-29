//! The looking-for-group board on the root sphere (Django's `board/views.py` over
//! `ListingService`): the board with its filters, the add-listing form, a listing's page
//! and its author's close, reopen and publish. Everywhere but the root sphere the board
//! is a 404. Every listing id a write names is read back against the sphere and the
//! signed-in author; anyone else's listing reads as not there.
//!
//! Responding, the responses page and party invites live in `board_responses`; editing in
//! `board_edit`; the tag facets in `board_facets`.

use crate::http::forms::checked;
use crate::write;
use std::collections::BTreeMap;

use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::panel_event_settings::media_url;
use crate::http::handlers::{board_facets, board_responses};
use crate::http::panel::{Choice, pages, query_pairs};
use crate::http::shell::{Preview, page_title, set_preview, set_title, shell};
use crate::stamp::Stamp;
use crate::uploads;

pub(crate) const BOARD_URL: &str = "/board/";
const TITLE_MAX_LENGTH: usize = 255;
const TEXT_MAX_LENGTH: usize = 255;
const SEARCH_MAX_LENGTH: usize = 100;
pub(crate) const OPEN_FOR_DAYS: i64 = 30;
/// Django's `unique_upload_to` folder for a `Listing`'s files.
const HEADER_IMAGE: (&str, &str) = ("header_image", "listings");

/// Django's `ListingSeeking`.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ListingSeeking")]
pub(crate) enum Seeking {
    Players,
    Gm,
}

impl Seeking {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "players" => Some(Self::Players),
            "gm" => Some(Self::Gm),
            _ => None,
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::Players => "players",
            Self::Gm => "gm",
        }
    }
}

/// Django's `ListingStatus`.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ListingStatus")]
pub(crate) enum Status {
    Draft,
    Open,
    Closed,
}

impl Status {
    pub(crate) fn parse(value: &str) -> Self {
        match value {
            "open" => Self::Open,
            "closed" => Self::Closed,
            _ => Self::Draft,
        }
    }
}

/// Django's `ListingContact`: where the party reaches the author.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ListingContact")]
pub(crate) enum Contact {
    Discord,
    Email,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ListingCard {
    id: i64,
    seeking: Seeking,
    status: Status,
    party_formed: bool,
    title: String,
    what: String,
    // The date and time in the reader's words, then the author's own description.
    when: String,
    medium: String,
    place: String,
    author_name: String,
    // The picked tags' names, by name.
    tags: Vec<String>,
}

/// Django's `TagCategoryOptionsDTO`: one category's tags, each by its path from the root.
#[derive(Serialize, TS)]
#[ts(export, rename = "ListingTagCategory")]
pub(crate) struct TagCategory {
    slug: String,
    name: String,
    options: Vec<Choice>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ListingDetail {
    card: ListingCard,
    // Already rendered from the author's Markdown.
    description: String,
    seats: Option<i64>,
    contact: Contact,
    // Django's `header_image_url`; `None` when the listing has none.
    header_image_url: Option<String>,
    is_author: bool,
    own_response: Option<board_responses::OwnResponse>,
    can_respond: bool,
    // The author's count of people still waiting for an answer.
    waiting_count: Option<i64>,
    party_members: Vec<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct BoardFilters {
    looking_for: String,
    q: String,
    closed: bool,
}

#[derive(db::FromRow)]
pub(crate) struct ListingRow {
    pub(crate) id: i64,
    pub(crate) seeking: String,
    pub(crate) status: String,
    pub(crate) party_formed: bool,
    pub(crate) title: String,
    pub(crate) what: String,
    pub(crate) description: String,
    pub(crate) seats: Option<i64>,
    pub(crate) medium: String,
    pub(crate) place: String,
    pub(crate) starts_at: Option<Stamp>,
    pub(crate) when_text: String,
    pub(crate) contact: String,
    pub(crate) party_id: Option<i64>,
    pub(crate) author_id: i64,
    pub(crate) author_name: String,
    pub(crate) header_image: String,
    pub(crate) header_image_original_name: String,
}

// NOTE: collect a listing's linked parties once. Checking for them inside the membership
// predicate can make SQLite reread every response for each respondent.
macro_rules! listing_select {
    ($where:literal) => {
        concat!(
            "SELECT l.id AS id, l.seeking AS seeking, l.status AS status,
        EXISTS (SELECT 1
                  FROM (SELECT l.party_id AS party_id
                        UNION
                        SELECT p.party_id FROM listing_response p
                         WHERE p.listing_id = l.id AND p.party_id IS NOT NULL) linked
                  JOIN party_membership m ON m.party_id = linked.party_id AND m.status = 'active'
                  JOIN listing_response r ON r.listing_id = l.id AND r.user_id = m.member_id)
          AS party_formed,
        l.title AS title, l.what AS what, l.description AS description, l.seats AS seats, l.medium AS medium,
        l.place AS place, l.starts_at AS starts_at, l.when_text AS when_text, l.contact AS contact,
        l.party_id AS party_id, l.author_id AS author_id, u.name AS author_name,
        l.header_image AS header_image, l.header_image_original_name AS header_image_original_name
   FROM listing l JOIN \"user\" u ON u.id = l.author_id ",
            $where
        )
    };
}

fn when(context: &Context, row: &ListingRow) -> String {
    let date = row
        .starts_at
        .as_deref()
        .and_then(|stored| context.local(stored))
        .map(|at| crate::dates::render(context.locale, &at, crate::dates::datetime_format(context.locale)));
    match (date, row.when_text.is_empty()) {
        (Some(date), true) => date,
        (Some(date), false) => format!("{date} · {}", row.when_text),
        (None, _) => row.when_text.clone(),
    }
}

fn card(context: &Context, row: &ListingRow, tags: &mut BTreeMap<i64, Vec<String>>) -> ListingCard {
    ListingCard {
        id: row.id,
        seeking: Seeking::parse(&row.seeking).unwrap_or(Seeking::Players),
        status: Status::parse(&row.status),
        party_formed: row.party_formed,
        title: row.title.clone(),
        what: row.what.clone(),
        when: when(context, row),
        medium: row.medium.clone(),
        place: row.place.clone(),
        author_name: row.author_name.clone(),
        tags: tags.remove(&row.id).unwrap_or_default(),
    }
}

#[derive(db::FromRow)]
struct PickedTag {
    listing_id: i64,
    name: String,
}

/// The tags picked on the sphere's listings, or on one of them, each listing's by name.
async fn picked_tags(sphere_id: i64, listing_id: Option<i64>) -> laravel::Result<BTreeMap<i64, Vec<String>>> {
    let rows: Vec<PickedTag> = db::query!(
        "SELECT p.listing_id AS listing_id, t.name AS name
           FROM listing_picked_tags p
           JOIN tag t ON t.id = p.tag_id
           JOIN listing l ON l.id = p.listing_id
          WHERE l.sphere_id = {sphere_id} AND ({listing_id} IS NULL OR l.id = {listing_id})
          ORDER BY t.name, t.id"
    )
    .select_as()
    .await?;
    Ok(tags_by_listing(rows))
}

fn tags_by_listing(rows: Vec<PickedTag>) -> BTreeMap<i64, Vec<String>> {
    let mut tags: BTreeMap<i64, Vec<String>> = BTreeMap::new();
    for row in rows {
        tags.entry(row.listing_id).or_default().push(row.name);
    }
    tags
}

#[derive(db::FromRow)]
struct TagRow {
    id: i64,
    name: String,
    parent_id: Option<i64>,
    category_slug: String,
    category_name: String,
}

/// Django's `TagService.picker`: every category with tags, by name, each tag by its path.
pub(crate) async fn tag_categories() -> laravel::Result<Vec<TagCategory>> {
    let rows: Vec<TagRow> = db::query!(
        "SELECT t.id AS id, t.name AS name, t.parent_id AS parent_id, c.slug AS category_slug,
                c.name AS category_name
           FROM tag t JOIN tag_category c ON c.id = t.category_id"
    )
    .select_as()
    .await?;
    let by_id: BTreeMap<i64, &TagRow> = rows.iter().map(|row| (row.id, row)).collect();
    let path = |row: &TagRow| {
        let mut names = vec![row.name.as_str()];
        let mut parent = row.parent_id;
        while let Some(found) = parent.and_then(|id| by_id.get(&id)) {
            if names.len() > by_id.len() {
                break;
            }
            names.push(found.name.as_str());
            parent = found.parent_id;
        }
        names.reverse();
        names.join(" \u{203a} ")
    };
    let mut categories: BTreeMap<&str, TagCategory> = BTreeMap::new();
    for row in &rows {
        categories
            .entry(row.category_slug.as_str())
            .or_insert_with(|| TagCategory {
                slug: row.category_slug.clone(),
                name: row.category_name.clone(),
                options: Vec::new(),
            })
            .options
            .push(Choice {
                value: row.id.to_string(),
                label: path(row),
            });
    }
    let mut categories: Vec<TagCategory> = categories.into_values().collect();
    for category in &mut categories {
        category
            .options
            .sort_by_cached_key(|option| option.label.to_lowercase());
    }
    categories.sort_by_cached_key(|category| category.name.to_lowercase());
    Ok(categories)
}

#[derive(db::FromRow)]
struct TagId {
    id: i64,
}

#[derive(db::FromRow)]
struct LedParty {
    id: i64,
    name: String,
}

/// Django's `led_parties`: the parties the author leads, oldest first, for the
/// listing's party field.
pub(crate) async fn led_parties(context: &Context, leader_id: i64) -> laravel::Result<Vec<Choice>> {
    let rows: Vec<LedParty> = db::query!("SELECT id, name FROM party WHERE leader_id = {leader_id} ORDER BY id")
        .select_as()
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| Choice {
            value: row.id.to_string(),
            label: if row.name.is_empty() {
                context.locale.t("Your party")
            } else {
                row.name
            },
        })
        .collect())
}

/// Django's optional `TypedChoiceField` over the led parties; with none led the form
/// has no party field and the listing shows none.
fn clean_party(context: &Context, raw: Option<&String>, led: &[Choice], errors: &mut InvalidInput) -> Option<i64> {
    let value = raw.map_or("", String::as_str);
    if led.is_empty() || value.is_empty() {
        return None;
    }
    let picked = led
        .iter()
        .find(|choice| choice.value == value)
        .and_then(|choice| choice.value.parse().ok());
    if picked.is_none() {
        let message = context
            .locale
            .t("Select a valid choice. %(value)s is not one of the available choices.");
        errors.add("party", message.replace("%(value)s", value));
    }
    picked
}

pub(crate) async fn tag_ids() -> laravel::Result<Vec<i64>> {
    let rows: Vec<TagId> = db::query!("SELECT id FROM tag").select_as().await?;
    Ok(rows.into_iter().map(|row| row.id).collect())
}

/// Django's `TypedMultipleChoiceField(coerce=int)` over every tag.
fn clean_tags(context: &Context, raw: &[String], known: &[i64], errors: &mut InvalidInput) -> Vec<i64> {
    let mut picked = Vec::new();
    for value in raw {
        match value.trim().parse::<i64>() {
            Ok(id) if known.contains(&id) => {
                if !picked.contains(&id) {
                    picked.push(id);
                }
            }
            _ => {
                let message = context
                    .locale
                    .t("Select a valid choice. %(value)s is not one of the available choices.");
                errors.add("tags", message.replace("%(value)s", value));
                return Vec::new();
            }
        }
    }
    picked
}

/// Django's `_BoardGate`: the board lives on the root sphere only.
pub(crate) fn gate(context: &Context) -> laravel::Result<()> {
    if context.is_root_sphere() {
        Ok(())
    } else {
        Err(laravel::abort(404))
    }
}

pub(crate) fn sign_in(context: &Context) -> Response {
    Redirect::to(format!("/crowd/login-required/?next={}", context.path)).into_response()
}

/// Django's `_search_key`: ASCII and case-folded, so "MORK" finds "Mörk".
pub(crate) fn search_key(text: &str) -> String {
    text.ascii().to_lowercase()
}

#[laravel::query]
pub(crate) struct BoardQuery {
    looking_for: Option<String>,
    q: Option<String>,
    closed: Option<String>,
}

pub(crate) async fn index(Query(query): Query<BoardQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    gate(&context)?;
    let looking_for = query.looking_for.unwrap_or_default();
    // Django's `LOOKING_FOR`: a game to join is a listing seeking players, and back.
    let seeking = match looking_for.as_str() {
        "game" => Some(Seeking::Players.as_str()),
        "players" => Some(Seeking::Gm.as_str()),
        _ => None,
    };
    let q: String = query
        .q
        .unwrap_or_default()
        .trim()
        .chars()
        .take(SEARCH_MAX_LENGTH)
        .collect();
    let closed = matches!(query.closed.as_deref(), Some("on" | "true" | "1"));
    let pairs = query_pairs(context.query.as_deref());
    let tag_ids = board_facets::picked_tag_ids(&pairs);
    let sphere_id = context.sphere.id;
    let rows: Vec<ListingRow> = db::default_connection()?
        .query(listing_select!(
            "WHERE l.sphere_id = $1 AND (l.status = 'open' OR ($2 AND l.status = 'closed'))
               AND ($3 IS NULL OR l.seeking = $4)
             ORDER BY CASE WHEN l.status = 'open' THEN 0 ELSE 1 END, l.opened_at DESC, l.id DESC"
        ))
        .bind(sphere_id)
        .bind(closed)
        .bind(seeking)
        .bind(seeking)
        .select_as()
        .await?;
    let words: Vec<String> = search_key(&q).split_whitespace().map(str::to_owned).collect();
    let searched: Vec<i64> = rows
        .iter()
        .filter(|row| {
            let haystack = search_key(&format!("{} {}", row.title, row.what));
            words.iter().all(|word| haystack.contains(word.as_str()))
        })
        .map(|row| row.id)
        .collect();
    let found = board_facets::search(sphere_id, closed, &searched, &tag_ids).await?;
    let by_id: BTreeMap<i64, &ListingRow> = rows.iter().map(|row| (row.id, row)).collect();
    let matching: Vec<&ListingRow> = found
        .listing_ids
        .iter()
        .filter_map(|id| by_id.get(id).copied())
        .collect();
    let total = i64::try_from(matching.len()).unwrap_or(i64::MAX);
    let pages = pages(&pairs, total);
    let mut tags = found.tag_names;
    let listings: Vec<ListingCard> = matching
        .into_iter()
        .skip(usize::try_from(pages.offset()).unwrap_or_default())
        .take(usize::try_from(pages.per_page()).unwrap_or_default())
        .map(|row| card(&context, row, &mut tags))
        .collect();
    let filtered = seeking.is_some() || !q.is_empty() || closed || !tag_ids.is_empty();
    let facets = found.facets;
    let filters = BoardFilters {
        looking_for: if seeking.is_some() {
            looking_for
        } else {
            "any".to_owned()
        },
        q,
        closed,
    };
    set_title(&context, &context.locale.t("Board"), true);
    let signed_in = context.viewer.is_some();
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Board/Index",
        props! { shell, listings, filters, facets, filtered, pages, fullPath => context.full_path(), signedIn => signed_in },
    )
    .into_response())
}

/// Django's `MyListingsPageView`: every listing the viewer wrote on this sphere, drafts and
/// closed ones too, newest first.
pub(crate) async fn mine(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    gate(&context)?;
    let Some(author_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(sign_in(&context));
    };
    let sphere_id = context.sphere.id;
    let rows: Vec<ListingRow> = db::default_connection()?
        .query(listing_select!(
            "WHERE l.sphere_id = $1 AND l.author_id = $2 ORDER BY l.creation_time DESC, l.id DESC"
        ))
        .bind(sphere_id)
        .bind(author_id)
        .select_as()
        .await?;
    let mut tags = if rows.is_empty() {
        BTreeMap::new()
    } else {
        // Keep both filters in SQL so even a prolific author needs only two bind parameters.
        let picks: Vec<PickedTag> = db::query!(
            "SELECT p.listing_id AS listing_id, t.name AS name
               FROM listing_picked_tags p
               JOIN tag t ON t.id = p.tag_id
              WHERE p.listing_id IN (SELECT id FROM listing WHERE sphere_id = {sphere_id} AND author_id = {author_id})
              ORDER BY t.name, t.id"
        )
        .select_as()
        .await?;
        tags_by_listing(picks)
    };
    let listings: Vec<ListingCard> = rows.iter().map(|row| card(&context, row, &mut tags)).collect();
    set_title(&context, &context.locale.t("My listings"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Board/Mine", props! { shell, listings }).into_response())
}

/// Django's `contact_channels`: the ways the author's profile can be reached.
pub(crate) async fn contact_channels(user_id: i64) -> laravel::Result<Vec<Contact>> {
    #[derive(db::FromRow)]
    struct Reach {
        discord_username: String,
        email: String,
    }
    let reach: Option<Reach> = db::query!("SELECT discord_username, email FROM \"user\" WHERE id = {user_id}")
        .select_one_as()
        .await?;
    Ok(reach.map_or_default(|reach| {
        [
            (Contact::Discord, !reach.discord_username.is_empty()),
            (Contact::Email, !reach.email.is_empty()),
        ]
        .into_iter()
        .filter_map(|(contact, reachable)| reachable.then_some(contact))
        .collect()
    }))
}

pub(crate) fn contact_choices(context: &Context, channels: &[Contact]) -> Vec<Choice> {
    let all = [Contact::Discord, Contact::Email];
    let offered: Vec<_> = all.iter().filter(|contact| channels.contains(contact)).collect();
    let shown = if offered.is_empty() {
        all.iter().collect()
    } else {
        offered
    };
    shown
        .into_iter()
        .map(|contact| Choice {
            value: contact_name(*contact).to_owned(),
            label: match contact {
                Contact::Discord => context.locale.t("Discord"),
                Contact::Email => context.locale.t("Account email"),
            },
        })
        .collect()
}

pub(crate) async fn create(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(sign_in(&context));
    };
    let channels = contact_channels(viewer.id).await?;
    let contacts = contact_choices(&context, &channels);
    let tag_categories = tag_categories().await?;
    let parties = led_parties(&context, viewer.id).await?;
    set_title(&context, &context.locale.t("Add listing"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Board/Create",
        props! { shell, contacts, tagCategories => tag_categories, hasContact => !channels.is_empty(), parties, openForDays => OPEN_FOR_DAYS, values => None::<crate::http::handlers::board_edit::ListingFormValues> },
    )
    .into_response())
}

#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct ListingInput {
    seeking: Option<String>,
    title: Option<String>,
    what: Option<String>,
    description: Option<String>,
    starts_at: Option<String>,
    when_text: Option<String>,
    medium: Option<String>,
    place: Option<String>,
    seats: Option<String>,
    contact: Option<String>,
    tags: Option<Vec<String>>,
    party: Option<String>,
    publish: Option<String>,
    header_image: Option<UploadedFile>,
    #[serde(rename = "header_image-clear")]
    header_image_clear: Option<String>,
}

pub(crate) struct Cleaned {
    pub(crate) seeking: &'static str,
    pub(crate) title: String,
    pub(crate) what: String,
    pub(crate) description: String,
    pub(crate) starts_at: Option<Stamp>,
    pub(crate) when_text: String,
    pub(crate) medium: String,
    pub(crate) place: String,
    pub(crate) seats: Option<i64>,
    pub(crate) contact: &'static str,
    pub(crate) tags: Vec<i64>,
    pub(crate) party_id: Option<i64>,
    // A new header image stored, or `("", "")` to remove it; `None` keeps the stored one.
    pub(crate) header: Option<(String, String)>,
}

fn text(value: Option<&String>) -> String {
    value.map_or_else(String::new, |value| value.trim().to_owned())
}

/// Django's `PositiveSmallIntegerField(min 1, max 99)` for a listing's seats.
fn seats(context: &Context, value: Option<&String>, errors: &mut InvalidInput) -> Option<i64> {
    let raw = text(value);
    if raw.is_empty() {
        return None;
    }
    let problem = match raw.parse::<i64>() {
        Ok(seats) if (1..=99).contains(&seats) => return Some(seats),
        Ok(seats) if seats < 1 => context.locale.t("Ensure this value is greater than or equal to 1."),
        Ok(_) => context.locale.t("Ensure this value is less than or equal to 99."),
        Err(_) => context.locale.t("Enter a whole number."),
    };
    errors.add("seats", problem);
    None
}

/// Django's `DateTimeField` for when the listing starts; empty is none.
fn starts_at(context: &Context, raw: &str, errors: &mut InvalidInput) -> Option<Stamp> {
    if raw.is_empty() {
        return None;
    }
    let parsed = context.stored_from_input(raw);
    if parsed.is_none() {
        errors.add("starts_at", context.locale.t("Enter a valid date/time."));
    }
    parsed
}

/// Django's `ListingForm`, with its rule that a listing says when, drafts too. The header
/// image is checked with the other fields and stored only when they all pass.
pub(crate) async fn clean(
    context: &Context,
    input: &ListingInput,
    (known_tags, led): (&[i64], &[Choice]),
) -> laravel::Result<Result<Cleaned, InvalidInput>> {
    let t = |msgid: &str| context.locale.t(msgid);
    let mut errors = InvalidInput::new();
    let required = t("This field is required.");
    let seeking = input.seeking.as_deref().and_then(Seeking::parse).map(Seeking::as_str);
    if seeking.is_none() {
        errors.add("seeking", required.clone());
    }
    let title = text(input.title.as_ref());
    if title.is_empty() {
        errors.add("title", required.clone());
    } else if title.chars().count() > TITLE_MAX_LENGTH {
        errors.add("title", t("Ensure this value has at most 255 characters."));
    }
    let what = text(input.what.as_ref());
    if what.is_empty() {
        errors.add("what", required.clone());
    }
    let when_text = text(input.when_text.as_ref());
    let medium = text(input.medium.as_ref());
    let place = text(input.place.as_ref());
    for (key, value) in [
        ("what", &what),
        ("when_text", &when_text),
        ("medium", &medium),
        ("place", &place),
    ] {
        if value.chars().count() > TEXT_MAX_LENGTH {
            errors.add(key, t("Ensure this value has at most 255 characters."));
        }
    }
    let raw_start = text(input.starts_at.as_ref());
    let starts_at = starts_at(context, &raw_start, &mut errors);
    let seats = seats(context, input.seats.as_ref(), &mut errors);
    let tags = clean_tags(
        context,
        input.tags.as_deref().unwrap_or_default(),
        known_tags,
        &mut errors,
    );
    let party_id = clean_party(context, input.party.as_ref(), led, &mut errors);
    let contact = match input.contact.as_deref() {
        Some("discord") => Some("discord"),
        Some("email") => Some("email"),
        _ => None,
    };
    if contact.is_none() {
        errors.add("contact", required);
    }
    if raw_start.is_empty() && when_text.is_empty() {
        errors.add("when_text", t("Give a date and time, or describe when."));
    }
    let upload = (
        input.header_image.as_ref(),
        checked(input.header_image_clear.as_deref()),
    );
    let header = uploads::file_change(context.locale, &mut errors, HEADER_IMAGE, upload, uploads::check_image).await?;
    let (Some(seeking), Some(contact)) = (seeking, contact) else {
        return Ok(Err(errors));
    };
    if !errors.is_empty() {
        return Ok(Err(errors));
    }
    Ok(Ok(Cleaned {
        seeking,
        title,
        what,
        description: text(input.description.as_ref()),
        starts_at,
        when_text,
        medium,
        place,
        seats,
        contact,
        tags,
        party_id,
        header,
    }))
}

/// Removes a header image stored for a write that was then refused, as no row names it.
pub(crate) async fn discard_header(listing: &Cleaned) {
    if let Some((stored, _)) = listing.header.as_ref().filter(|(stored, _)| !stored.is_empty()) {
        uploads::delete(stored).await;
    }
}

pub(crate) fn contact_missing(context: &Context, contact: &str) -> String {
    if contact == "discord" {
        context
            .locale
            .t("Add your Discord username to your profile, or pick another contact.")
    } else {
        context
            .locale
            .t("Add an email address to your profile, or pick another contact.")
    }
}

pub(crate) const fn contact_name(contact: Contact) -> &'static str {
    match contact {
        Contact::Discord => "discord",
        Contact::Email => "email",
    }
}

pub(crate) async fn store(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(sign_in(&context));
    };
    let input: ListingInput = request.validate().await?;
    let led = led_parties(&context, viewer.id).await?;
    let listing = clean(&context, &input, (&tag_ids().await?, &led)).await??;
    let tags = &listing.tags;
    let publish = input.publish.is_some();
    let author_id = viewer.id;
    if publish {
        let channels = contact_channels(author_id).await?;
        if !channels.iter().any(|contact| contact_name(*contact) == listing.contact) {
            discard_header(&listing).await;
            let mut errors = InvalidInput::new();
            errors.add("contact", contact_missing(&context, listing.contact));
            return Err(errors.into());
        }
    }
    let (header_image, header_name) = listing.header.clone().unwrap_or_default();
    let now = context.now_stored();
    let (status, opened_at) = if publish {
        ("open", Some(now.clone()))
    } else {
        ("draft", None)
    };
    let sphere_id = context.sphere.id;
    let id = write::transaction(async |tx| {
        let id = db::query!(
            tx,
            "INSERT INTO listing (seeking, title, what, description, seats, medium, place, starts_at, when_text,
               contact, status, opened_at, header_image, header_image_original_name, creation_time, author_id,
               sphere_id, party_id)
         VALUES ({listing.seeking}, {listing.title}, {listing.what}, {listing.description}, {listing.seats},
               {listing.medium}, {listing.place}, {listing.starts_at}, {listing.when_text}, {listing.contact},
               {status}, {opened_at}, {header_image}, {header_name}, {now}, {author_id}, {sphere_id},
               {listing.party_id})
         RETURNING id"
        )
        .insert_returning_id()
        .await?
        .or_abort(500)?;
        for tag_id in tags {
            db::query!(
                tx,
                "INSERT INTO listing_picked_tags (listing_id, tag_id) VALUES ({id}, {tag_id})"
            )
            .insert()
            .await?;
        }
        Ok(id)
    })
    .await?;
    crate::note!(listing = id, author = author_id, status, "listing created");
    let message = if publish {
        context.locale.t("Listing published.")
    } else {
        context.locale.t("Draft saved.")
    };
    inertia::flash("success", message)?;
    Ok(Redirect::to(format!("{BOARD_URL}{id}/")).into_response())
}

pub(crate) async fn read(sphere_id: i64, id: i64) -> laravel::Result<Option<ListingRow>> {
    db::default_connection()?
        .query(listing_select!("WHERE l.id = $1 AND l.sphere_id = $2"))
        .bind(id)
        .bind(sphere_id)
        .select_one_as()
        .await
}

pub(crate) async fn show(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    gate(&context)?;
    let row = read(context.sphere.id, id).await?.ok_or_else(|| laravel::abort(404))?;
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let is_author = viewer_id == Some(row.author_id);
    let status = Status::parse(&row.status);
    if status == Status::Draft && !is_author {
        return Err(laravel::abort(404));
    }
    let own_response = match viewer_id {
        Some(viewer_id) if !is_author => board_responses::own_response(id, viewer_id).await?,
        _ => None,
    };
    let can_respond = viewer_id
        .is_some_and(|viewer_id| board_responses::can_respond(status, row.author_id, viewer_id, own_response.as_ref()));
    let response_contacts = match viewer_id {
        Some(viewer_id) if can_respond => contact_choices(&context, &contact_channels(viewer_id).await?),
        _ => Vec::new(),
    };
    let waiting_count = if is_author {
        Some(board_responses::counts(id).await?.waiting())
    } else {
        None
    };
    let party_members = board_responses::party_members(row.party_id).await?;
    let header_image_url = media_url(&row.header_image);
    let listing = ListingDetail {
        card: card(&context, &row, &mut picked_tags(context.sphere.id, Some(id)).await?),
        header_image_url: header_image_url.clone(),
        description: crate::markdown::to_html(&row.description),
        seats: row.seats,
        contact: if row.contact == "discord" {
            Contact::Discord
        } else {
            Contact::Email
        },
        is_author,
        own_response,
        can_respond,
        waiting_count,
        party_members,
    };
    set_title(&context, &row.title, true);
    // Django's `board/detail.html`: the header image is the link preview's, beside the root
    // sphere's own description.
    let description = context.locale.t(
        "A convention without spreadsheet chaos. Programme proposals, a schedule of rooms and tracks, sign-ups with seat limits and a waitlist.",
    );
    set_preview(
        &context,
        &Preview {
            title: &page_title(&context, &row.title, true),
            description: &description,
            image: header_image_url.as_deref(),
        },
    );
    let signed_in = viewer_id.is_some();
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Board/Detail",
        props! { shell, listing, responseContacts => response_contacts, signedIn => signed_in, openForDays => OPEN_FOR_DAYS },
    )
    .into_response())
}

/// Django's `_ListingActionView`: the author's own listing, in the state the action needs.
async fn act(request: &Request, id: i64, from: &str, to: &str) -> laravel::Result<Result<Context, Response>> {
    let context = Context::load(request).await?;
    gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(Err(sign_in(&context)));
    };
    let author_id = viewer.id;
    let sphere_id = context.sphere.id;
    let row = read(sphere_id, id).await?;
    let Some(row) = row.filter(|row| row.author_id == author_id) else {
        return Err(laravel::abort(404));
    };
    if row.status != from {
        inertia::flash(
            "error",
            context.locale.t("This listing has already changed. Nothing was done."),
        )?;
        return Ok(Err(Redirect::to(format!("{BOARD_URL}{id}/")).into_response()));
    }
    if to == "open" {
        let channels = contact_channels(author_id).await?;
        if !channels.iter().any(|contact| contact_name(*contact) == row.contact) {
            inertia::flash("error", contact_missing(&context, &row.contact))?;
            return Ok(Err(Redirect::to(format!("{BOARD_URL}{id}/")).into_response()));
        }
        let now = context.now_stored();
        db::query!(
            "UPDATE listing SET status = 'open', opened_at = {now}
              WHERE id = {id} AND sphere_id = {sphere_id} AND author_id = {author_id} AND status = {from}"
        )
        .update()
        .await?;
    } else {
        let now = context.now_stored();
        write::transaction(async |tx| {
            let changed = db::query!(
                tx,
                "UPDATE listing SET status = {to}
                  WHERE id = {id} AND sphere_id = {sphere_id} AND author_id = {author_id} AND status = {from}"
            )
            .update()
            .await?;
            // Django's `ListingService.close`: whoever still waits hears the listing closed.
            if changed > 0 && to == "closed" {
                crate::jobs::dismiss_waiting_responders(&[id], &now).await?;
            }
            Ok(())
        })
        .await?;
    }
    crate::note!(listing = id, from, to, "listing status changed by its author");
    Ok(Ok(context))
}

async fn action(request: Request, id: i64, from: &str, to: &str) -> laravel::Result<Response> {
    let context = match act(&request, id, from, to).await? {
        Ok(context) => context,
        Err(response) => return Ok(response),
    };
    let done = match from {
        "draft" => context.locale.t("Listing published."),
        "open" => context.locale.t("Listing closed."),
        _ => context.locale.t("Listing reopened."),
    };
    inertia::flash("success", done)?;
    Ok(Redirect::to(format!("{BOARD_URL}{id}/")).into_response())
}

pub(crate) async fn publish(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    action(request, id, "draft", "open").await
}

pub(crate) async fn close(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    action(request, id, "open", "closed").await
}

pub(crate) async fn reopen(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    action(request, id, "closed", "open").await
}
