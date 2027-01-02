//! Responding to a board listing (Django's `ListingService.respond`, `withdraw`, `decline`
//! and `add_to_party` behind `board/views.py`): the viewer's "I'm interested", the
//! author's responses page with its tabs, "Not this time" and adding a responder to a
//! party. A response's stage is read as Django's `_stage` reads it: joined from the
//! party, an invite whose membership is gone as waiting again, else the stored status.
//! Every write reads the listing back against the root sphere and, for the author's
//! writes, the signed-in author, and the response against that listing.

use crate::bell::{self, Bell};
use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use super::board::{self, Contact};
use crate::http::context::{Context, Locale};
use crate::http::handlers::board_limits;
use crate::http::handlers::crowd::fields;
use crate::http::panel::Choice;
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;

const MESSAGE_MAX_LENGTH: usize = 1000;
const PARTY_TOKEN_LENGTH: usize = 43;

/// Django's `ListingResponseStage`.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "ListingResponseStage")]
pub(crate) enum Stage {
    Waiting,
    Invited,
    Joined,
    Declined,
    NotChosen,
}

impl Stage {
    fn parse(value: &str) -> Self {
        match value {
            "invited" => Self::Invited,
            "joined" => Self::Joined,
            "declined" => Self::Declined,
            "not_chosen" => Self::NotChosen,
            _ => Self::Waiting,
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Invited => "invited",
            Self::Joined => "joined",
            Self::Declined => "declined",
            Self::NotChosen => "not_chosen",
        }
    }
}

/// Django's `ListingPartyContactDTO`: one person's address on the channel they picked.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ListingPartyContact")]
pub(crate) struct PartyContact {
    contact: Contact,
    address: String,
}

/// The viewer's own response, as the listing's page shows it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct OwnResponse {
    stage: Stage,
    decline_message: String,
    author_contact: Option<PartyContact>,
}

impl OwnResponse {
    /// The response as a closed listing shows it. A real close stores this stage; a listing a
    /// shadowban hides only shows it.
    pub(crate) fn after_close(self) -> Self {
        let stage = if self.stage == Stage::Waiting {
            Stage::NotChosen
        } else {
            self.stage
        };
        Self { stage, ..self }
    }
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ListingResponseRow {
    id: i64,
    user_name: String,
    user_slug: String,
    avatar_url: Option<String>,
    // The listing's author shadowbanned this person.
    is_shadowbanned: bool,
    message: String,
    stage: Stage,
    decline_message: String,
    // In the reader's words.
    created: String,
    created_iso: String,
    party_name: String,
    contact: Option<PartyContact>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ResponseCounts {
    waiting: i64,
    invited: i64,
    joined: i64,
    declined: i64,
}

// Every caller filters r.listing_id = $1. Reuse that bind so the database can collect the
// listing's party ids once, instead of scanning its responses for each active membership.
macro_rules! stage_sql {
    () => {
        "CASE
           WHEN EXISTS (SELECT 1 FROM party_membership m
                         WHERE m.member_id = r.user_id AND m.status = 'active'
                           AND (m.party_id = l.party_id
                                OR m.party_id IN (SELECT o.party_id FROM listing_response o
                                                   WHERE o.listing_id = $1 AND o.party_id IS NOT NULL)))
             THEN 'joined'
           WHEN r.status = 'invited' AND NOT EXISTS (SELECT 1 FROM party_membership m
                                                      WHERE m.party_id = r.party_id AND m.member_id = r.user_id)
             THEN 'waiting'
           ELSE r.status
         END"
    };
}

/// Django's `waiting_user_ids`: waiting responders and their bell languages, in response order.
///
/// # Errors
///
/// Returns the database's error.
pub(super) async fn waiting_responders(listing_id: i64) -> laravel::Result<Vec<(i64, Locale)>> {
    let rows: Vec<WaitingRow> = db::default_connection()?
        .query(concat!(
            "SELECT staged.user_id, u.language FROM (SELECT r.id AS id, r.user_id AS user_id, ",
            stage_sql!(),
            " AS stage FROM listing_response r JOIN listing l ON l.id = r.listing_id WHERE r.listing_id = $1) AS staged
             LEFT JOIN \"user\" u ON u.id = staged.user_id
             WHERE stage = 'waiting' ORDER BY staged.id"
        ))
        .bind(listing_id)
        .select_as()
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.user_id, row.language.as_deref().map_or(Locale::En, Locale::of)))
        .collect())
}

#[derive(db::FromRow)]
struct WaitingRow {
    user_id: i64,
    language: Option<String>,
}

macro_rules! response_select {
    ($where:literal) => {
        concat!(
            "SELECT r.id AS id, r.user_id AS user_id, u.name AS user_name, u.slug AS user_slug,
                    EXISTS (SELECT 1 FROM shadowban b WHERE b.owner_id = l.author_id AND b.target_id = r.user_id)
                      AS shadowbanned, r.message AS message,
                    r.decline_message AS decline_message, r.creation_time AS creation_time,
                    COALESCE(p.name, '') AS party_name, r.contact AS contact,
                    u.discord_username AS discord, u.email AS email,
                    l.contact AS author_contact, a.discord_username AS author_discord, a.email AS author_email, ",
            stage_sql!(),
            " AS stage
               FROM listing_response r
               JOIN listing l ON l.id = r.listing_id
               JOIN \"user\" u ON u.id = r.user_id
               JOIN \"user\" a ON a.id = l.author_id
               LEFT JOIN party p ON p.id = r.party_id ",
            $where
        )
    };
}

#[derive(db::FromRow)]
struct ResponseRow {
    id: i64,
    user_id: i64,
    user_name: String,
    user_slug: String,
    shadowbanned: bool,
    message: String,
    decline_message: String,
    creation_time: Stamp,
    party_name: String,
    contact: String,
    discord: String,
    email: String,
    author_contact: String,
    author_discord: String,
    author_email: String,
    stage: String,
}

fn party_contact(contact: &str, discord: &str, email: &str) -> PartyContact {
    if contact == "discord" {
        PartyContact {
            contact: Contact::Discord,
            address: discord.to_owned(),
        }
    } else {
        PartyContact {
            contact: Contact::Email,
            address: email.to_owned(),
        }
    }
}

async fn own(listing_id: i64, user_id: i64) -> laravel::Result<Option<ResponseRow>> {
    db::default_connection()?
        .query(response_select!("WHERE r.listing_id = $1 AND r.user_id = $2"))
        .bind(listing_id)
        .bind(user_id)
        .select_one_as()
        .await
}

async fn one(listing_id: i64, response_id: i64) -> laravel::Result<Option<ResponseRow>> {
    db::default_connection()?
        .query(response_select!("WHERE r.listing_id = $1 AND r.id = $2"))
        .bind(listing_id)
        .bind(response_id)
        .select_one_as()
        .await
}

/// What a listing's page shows the viewer of their own response.
pub(crate) async fn own_response(listing_id: i64, user_id: i64) -> laravel::Result<Option<OwnResponse>> {
    Ok(own(listing_id, user_id).await?.map(|row| {
        let stage = Stage::parse(&row.stage);
        OwnResponse {
            stage,
            decline_message: row.decline_message,
            author_contact: (stage == Stage::Joined)
                .then(|| party_contact(&row.author_contact, &row.author_discord, &row.author_email)),
        }
    }))
}

impl ResponseCounts {
    pub(crate) const fn waiting(&self) -> i64 {
        self.waiting
    }
}

/// Django's `count_by_tab`.
pub(crate) async fn counts(listing_id: i64) -> laravel::Result<ResponseCounts> {
    #[derive(db::FromRow)]
    struct Count {
        stage: String,
        count: i64,
    }
    let rows: Vec<Count> = db::default_connection()?
        .query(concat!(
            "SELECT stage, COUNT(*) AS count FROM (SELECT ",
            stage_sql!(),
            " AS stage FROM listing_response r JOIN listing l ON l.id = r.listing_id WHERE r.listing_id = $1) AS staged
             GROUP BY stage"
        ))
        .bind(listing_id)
        .select_as()
        .await?;
    let of = |stage: Stage| {
        rows.iter()
            .find(|row| row.stage == stage.as_str())
            .map_or(0, |row| row.count)
    };
    Ok(ResponseCounts {
        waiting: of(Stage::Waiting),
        invited: of(Stage::Invited),
        joined: of(Stage::Joined),
        declined: of(Stage::Declined),
    })
}

/// Django's `party_member_names`: who is already in the party the listing shows.
pub(crate) async fn party_members(party_id: Option<i64>) -> laravel::Result<Vec<String>> {
    #[derive(db::FromRow)]
    struct Name {
        name: String,
    }
    let Some(party_id) = party_id else {
        return Ok(Vec::new());
    };
    let names: Vec<Name> = db::query!(
        "SELECT u.name AS name FROM party_membership m JOIN \"user\" u ON u.id = m.member_id
          WHERE m.party_id = {party_id} AND m.status = 'active' ORDER BY m.id"
    )
    .select_as()
    .await?;
    Ok(names.into_iter().map(|row| row.name).collect())
}

/// Django's `_can_respond`.
pub(crate) fn can_respond(status: board::Status, author_id: i64, viewer_id: i64, own: Option<&OwnResponse>) -> bool {
    status == board::Status::Open && author_id != viewer_id && own.is_none()
}

fn stale(context: &Context) -> laravel::Result<()> {
    inertia::flash(
        "error",
        context.locale.t("This listing has already changed. Nothing was done."),
    )
}

fn to_detail(id: i64) -> Response {
    Redirect::to(format!("/board/{id}/")).into_response()
}

fn to_responses(id: i64) -> Response {
    Redirect::to(format!("/board/{id}/responses/")).into_response()
}

/// Django's `ListingResponseForm`, cleaned.
fn clean_response(
    context: &Context,
    form: &std::collections::HashMap<String, String>,
) -> Result<(String, &'static str), InvalidInput> {
    let mut errors = InvalidInput::new();
    let message = form.get("message").map_or("", |raw| raw.trim()).to_owned();
    if message.chars().count() > MESSAGE_MAX_LENGTH {
        errors.add(
            "message",
            context.locale.t("Ensure this value has at most 1000 characters."),
        );
    }
    let contact = match form.get("contact").map(String::as_str) {
        Some("discord") => Some("discord"),
        Some("email") => Some("email"),
        _ => None,
    };
    let Some(contact) = contact else {
        errors.add("contact", context.locale.t("This field is required."));
        return Err(errors);
    };
    if errors.is_empty() {
        Ok((message, contact))
    } else {
        Err(errors)
    }
}

/// Django's `notify_listing_interested`: the author's bell, in their language.
async fn ring_interested(
    context: &Context,
    listing: &board::ListingRow,
    responder: &str,
    message: &str,
    now: &Stamp,
) -> laravel::Result<()> {
    let speaks = bell::language(listing.author_id).await?;
    let title = speaks
        .t("%(name)s is interested in %(listing)s")
        .replace("%(name)s", responder)
        .replace("%(listing)s", &listing.title);
    let listing_id = listing.id;
    let payload = format!("{{\"listing_id\": {listing_id}}}");
    bell::ring(
        listing.author_id,
        Bell {
            kind: "listing_interested",
            title: &title,
            body: message,
            url: &format!("{}/board/{listing_id}/responses/", context.root_origin()),
            payload: &payload,
        },
        now,
    )
    .await
}

/// Django's `ListingRespondActionView`.
pub(crate) async fn respond(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    board::gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(context.sign_in_first());
    };
    let listing = board::read(context.sphere.id, id)
        .await?
        .ok_or_else(|| laravel::abort(404))?;
    let user_id = viewer.id;
    if board::Status::parse(&listing.status) == board::Status::Draft && listing.author_id != user_id {
        return Err(laravel::abort(404));
    }
    let (message, contact) = clean_response(&context, &fields(&request)?)?;
    let existing = own_response(id, user_id).await?;
    let throttled = board_limits::take_response(user_id).await?.err();
    if !can_respond(
        board::Status::parse(&listing.status),
        listing.author_id,
        user_id,
        existing.as_ref(),
    ) {
        match throttled {
            Some(throttled) => inertia::flash("error", throttled.message(&context))?,
            None => stale(&context)?,
        }
        return Ok(to_detail(id));
    }
    if let Some(throttled) = throttled {
        if board::shadowbans(user_id, listing.author_id).await?.hide_the_listing() {
            // The page shows this viewer a closed listing with no form, so a form error would be lost.
            inertia::flash("error", throttled.message(&context))?;
            return Ok(to_detail(id));
        }
        return Err(throttled.refusal(&context));
    }
    let channels = board::contact_channels(user_id).await?;
    if !channels.iter().any(|channel| board::contact_name(*channel) == contact) {
        let mut errors = InvalidInput::new();
        errors.add("contact", board::contact_missing(&context, contact));
        return Err(errors.into());
    }
    let now = context.now_stored();
    let created = write::transaction(async |tx| {
        // SAFETY: a close dismisses everyone still waiting; this response comes before it and is
        // dismissed too, or after it and is refused.
        write::lock_row("listing", id).await?;
        let inserted = db::query!(
            tx,
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id, user_id, party_id)
             SELECT {message}, {contact}, 'waiting', '', {now}, {id}, {user_id}, NULL
              WHERE EXISTS (SELECT 1 FROM listing WHERE id = {id} AND status = 'open')
             ON CONFLICT (listing_id, user_id) DO NOTHING"
        )
        .update()
        .await?;
        if inserted == 0 {
            return Ok(false);
        }
        ring_interested(&context, &listing, &viewer.name, &message, &now).await?;
        Ok(true)
    })
    .await?;
    if !created {
        stale(&context)?;
        return Ok(to_detail(id));
    }
    crate::note!(listing = id, user = user_id, "listing response created");
    inertia::flash("success", context.locale.t("The author will see you're interested."))?;
    Ok(to_detail(id))
}

/// Django's `ListingWithdrawActionView`: only a response still waiting is taken back.
pub(crate) async fn withdraw(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    board::gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(context.sign_in_first());
    };
    board::read(context.sphere.id, id)
        .await?
        .ok_or_else(|| laravel::abort(404))?;
    let user_id = viewer.id;
    let waiting = own(id, user_id)
        .await?
        .filter(|row| Stage::parse(&row.stage) == Stage::Waiting);
    let Some(row) = waiting else {
        stale(&context)?;
        return Ok(to_detail(id));
    };
    let response_id = row.id;
    let withdrawn = db::query!(
        "DELETE FROM listing_response
          WHERE id = {response_id} AND listing_id = {id} AND user_id = {user_id} AND status = 'waiting'"
    )
    .update()
    .await?;
    if withdrawn == 0 {
        stale(&context)?;
        return Ok(to_detail(id));
    }
    crate::note!(listing = id, user = user_id, "listing response withdrawn");
    inertia::flash("success", context.locale.t("Your response is withdrawn."))?;
    Ok(to_detail(id))
}

/// The author's listing, or a 404 (a sign-in redirect for nobody).
async fn authored(context: &Context, id: i64) -> laravel::Result<Result<board::ListingRow, Response>> {
    board::gate(context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(Err(context.sign_in_first()));
    };
    let author_id = viewer.id;
    let row = board::read(context.sphere.id, id).await?;
    row.filter(|row| row.author_id == author_id)
        .map(Ok)
        .ok_or_else(|| laravel::abort(404))
}

#[derive(db::FromRow)]
struct LedParty {
    id: i64,
    name: String,
}

/// Django's `led_parties`.
async fn led_parties(leader_id: i64) -> laravel::Result<Vec<LedParty>> {
    db::query!("SELECT id, name FROM party WHERE leader_id = {leader_id} ORDER BY id")
        .select_as()
        .await
}

#[laravel::query]
pub(crate) struct ResponsesQuery {
    tab: Option<String>,
}

/// Django's `ListingResponsesPageView`.
pub(crate) async fn index(
    Params(id): Params<i64>,
    Query(query): Query<ResponsesQuery>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let listing = match authored(&context, id).await? {
        Ok(listing) => listing,
        Err(response) => return Ok(response),
    };
    let tab = match query.tab.as_deref() {
        Some("invited") => Stage::Invited,
        Some("joined") => Stage::Joined,
        Some("declined") => Stage::Declined,
        _ => Stage::Waiting,
    };
    let rows: Vec<ResponseRow> = db::default_connection()?
        .query(concat!(
            "SELECT * FROM (",
            response_select!("WHERE r.listing_id = $1"),
            ") WHERE stage = $2 ORDER BY id"
        ))
        .bind(id)
        .bind(tab.as_str())
        .select_as()
        .await?;
    let mut pictures = crate::avatar::pictures(&rows.iter().map(|row| row.user_id).collect::<Vec<_>>()).await?;
    let responses: Vec<ListingResponseRow> = rows
        .into_iter()
        .map(|row| {
            let stage = Stage::parse(&row.stage);
            let created = context.local(&row.creation_time);
            ListingResponseRow {
                id: row.id,
                user_name: row.user_name,
                user_slug: row.user_slug,
                avatar_url: pictures.remove(&row.user_id),
                is_shadowbanned: row.shadowbanned,
                message: row.message,
                stage,
                decline_message: row.decline_message,
                created: created
                    .as_ref()
                    .map_or_default(|at| crate::dates::render(context.locale, at, "j.m.Y H:i")),
                created_iso: created.map_or_default(|at| at.to_string()),
                party_name: row.party_name,
                contact: (stage == Stage::Joined).then(|| party_contact(&row.contact, &row.discord, &row.email)),
            }
        })
        .collect();
    let counts = counts(id).await?;
    let parties: Vec<Choice> = led_parties(listing.author_id)
        .await?
        .into_iter()
        .map(|party| Choice {
            value: party.id.to_string(),
            label: if party.name.is_empty() {
                context.locale.t("Your party")
            } else {
                party.name
            },
        })
        .collect();
    let title = context
        .locale
        .t("Responses to %(title)s")
        .replace("%(title)s", &listing.title);
    set_title(&context, &title, true);
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Board/Responses",
        props! {
            shell,
            listingId => id,
            listingTitle => listing.title,
            tab,
            responses,
            counts,
            parties,
        },
    )
    .into_response())
}

/// Django's `ListingResponseDeclineActionView`.
pub(crate) async fn decline(
    Params((id, response_id)): Params<(i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let listing = match authored(&context, id).await? {
        Ok(listing) => listing,
        Err(response) => return Ok(response),
    };
    let form = fields(&request)?;
    let message = form.get("message").map_or("", |raw| raw.trim()).to_owned();
    if message.chars().count() > MESSAGE_MAX_LENGTH {
        inertia::flash(
            "error",
            context
                .locale
                .t("Keep the message under %(limit)d characters.")
                .replace("%(limit)d", &MESSAGE_MAX_LENGTH.to_string()),
        )?;
        return Ok(to_responses(id));
    }
    let response = one(id, response_id).await?.ok_or_else(|| laravel::abort(404))?;
    if Stage::parse(&response.stage) != Stage::Waiting {
        stale(&context)?;
        return Ok(to_responses(id));
    }
    // The answer and its bell commit together.
    let declined = write::transaction(async |tx| {
        let declined = db::query!(
            tx,
            "UPDATE listing_response SET status = 'declined', decline_message = {message}
              WHERE id = {response_id} AND listing_id = {id} AND status = 'waiting'"
        )
        .update()
        .await?;
        if declined == 0 {
            return Ok(false);
        }
        let speaks = bell::language(response.user_id).await?;
        let title = speaks
            .t("Not this time: %(listing)s")
            .replace("%(listing)s", &listing.title);
        let body = if message.is_empty() {
            speaks.t("The author went with other people this time.")
        } else {
            message
        };
        let payload = format!("{{\"listing_id\": {id}}}");
        bell::ring(
            response.user_id,
            Bell {
                kind: "listing_declined",
                title: &title,
                body: &body,
                url: &format!("{}/board/{id}/", context.root_origin()),
                payload: &payload,
            },
            &context.now_stored(),
        )
        .await?;
        Ok(true)
    })
    .await?;
    if !declined {
        stale(&context)?;
        return Ok(to_responses(id));
    }
    crate::note!(listing = id, response = response_id, "listing response declined");
    inertia::flash("success", context.locale.t("They'll be told it's not this time."))?;
    Ok(to_responses(id))
}

/// Django's `ListingResponseInviteActionView` and `ListingService.add_to_party`: a new
/// party named after the listing, or one the author leads; the responder is invited
/// to it and, unless already in it, told in their bell.
pub(crate) async fn invite(
    Params((id, response_id)): Params<(i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let listing = match authored(&context, id).await? {
        Ok(listing) => listing,
        Err(response) => return Ok(response),
    };
    let author_id = listing.author_id;
    let form = fields(&request)?;
    let picked = form.get("party").map_or("", |raw| raw.trim());
    let led = led_parties(author_id).await?;
    let party = if picked.is_empty() {
        None
    } else {
        let Some(party) = picked
            .parse::<i64>()
            .ok()
            .and_then(|pk| led.into_iter().find(|party| party.id == pk))
        else {
            stale(&context)?;
            return Ok(to_responses(id));
        };
        Some(party)
    };
    let response = one(id, response_id).await?.ok_or_else(|| laravel::abort(404))?;
    if Stage::parse(&response.stage) != Stage::Waiting {
        stale(&context)?;
        return Ok(to_responses(id));
    }
    let now = context.now_stored();
    let member_id = response.user_id;
    // The invitation, its bell and its mail job commit together.
    let invited = write::transaction(async |tx| {
        let joined = join_party(tx, &listing, party, (id, response_id, member_id), &now).await?;
        let Some((party_id, party_name, already_member)) = joined else {
            return Ok(None);
        };
        if !already_member {
            ring_invited(&context, &listing, member_id, party_name, &now).await?;
        }
        Ok(Some(party_id))
    })
    .await?;
    let Some(party_id) = invited else {
        stale(&context)?;
        return Ok(to_responses(id));
    };
    crate::note!(
        listing = id,
        response = response_id,
        party = party_id,
        "listing response invited to a party"
    );
    inertia::flash(
        "success",
        context.locale.t("Invitation sent. They join once they accept it."),
    )?;
    Ok(to_responses(id))
}

/// The party a responder is invited to: one the author leads, or a new one named after the
/// listing with the author as its active leader. Returns it with whether the responder
/// was already an active member. `None` when the response no longer waits: another request
/// answered it, or the party was deleted, since this one read them, as Django's row lock on the
/// listing would show.
async fn join_party(
    tx: &mut db::AnyTransaction<'_>,
    listing: &board::ListingRow,
    party: Option<LedParty>,
    (id, response_id, member_id): (i64, i64, i64),
    now: &Stamp,
) -> laravel::Result<Option<(i64, String, bool)>> {
    let author_id = listing.author_id;
    let title = listing.title.clone();
    if let Some(party) = &party
        && !write::lock_row("party", party.id).await?
    {
        return Ok(None);
    }
    let claimed = db::query!(
        tx,
        "UPDATE listing_response SET status = 'invited'
              WHERE id = {response_id} AND listing_id = {id} AND status = 'waiting'"
    )
    .update()
    .await?;
    if claimed == 0 {
        return Ok(None);
    }
    let (party_id, party_name) = if let Some(party) = party {
        (party.id, party.name)
    } else {
        let token = laravel::str::random(PARTY_TOKEN_LENGTH);
        let party_id = db::query!(
            tx,
            "INSERT INTO party (name, created_at, leader_id, invite_token)
                 VALUES ({title}, {now}, {author_id}, {token}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        db::query!(
            tx,
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
                 VALUES ('accept_by_default', 'active', {author_id}, {party_id})"
        )
        .insert()
        .await?;
        (party_id, title.clone())
    };
    db::query!(
        tx,
        "UPDATE listing_response SET party_id = {party_id} WHERE id = {response_id} AND listing_id = {id}"
    )
    .update()
    .await?;
    let active = db::query!(
        tx,
        "SELECT 1 FROM party_membership WHERE party_id = {party_id} AND member_id = {member_id} AND status = 'active'"
    )
    .scalar::<i64>()
    .await?
    .is_some();
    db::query!(
        tx,
        "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_invites', 'invited', {member_id}, {party_id})
             ON CONFLICT (party_id, member_id) DO NOTHING"
    )
    .update()
    .await?;
    Ok(Some((party_id, party_name, active)))
}

/// Django's `notify_listing_party_invited`: the invitee's bell, in their language.
async fn ring_invited(
    context: &Context,
    listing: &board::ListingRow,
    member_id: i64,
    party_name: String,
    now: &Stamp,
) -> laravel::Result<()> {
    let speaks = bell::language(member_id).await?;
    let shown_party = if party_name.is_empty() {
        speaks.t("their party")
    } else {
        party_name
    };
    let title = speaks
        .t("%(member)s invited you to %(party)s")
        .replace("%(member)s", &listing.author_name)
        .replace("%(party)s", &shown_party);
    let body = speaks
        .t("You showed interest in %(listing)s. Accept to join the party and share contact. Session signups still need your OK unless you allow direct enrollment.")
        .replace("%(listing)s", &listing.title);
    let url = format!("{}/crowd/profile/parties/", context.root_origin());
    // Django's `_invite_to_party` delivers: the bell, and mail to a proven address.
    bell::deliver(
        member_id,
        Bell {
            kind: "party_invite",
            title: &title,
            body: &body,
            url: &url,
            payload: "{}",
        },
        now,
    )
    .await
}

/// A listing the party came from, as the party's page links it.
#[derive(Serialize, TS)]
#[ts(export, rename = "PartyListing")]
pub(crate) struct PartyListing {
    id: i64,
    title: String,
}

/// One party member's address, as the board shared it with the viewer.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct MemberContact {
    user_id: i64,
    contact: PartyContact,
}

#[derive(db::FromRow)]
struct PartyListingRow {
    id: i64,
    title: String,
    author_id: i64,
}

/// Django's `ListingService.party_listings`: the published listings that formed or fed the
/// party, and the addresses the viewer swapped through them. The caller has already read
/// the party through the viewer's own membership.
pub(crate) async fn party_listings(
    party_id: i64,
    viewer_id: i64,
) -> laravel::Result<(Vec<PartyListing>, Vec<MemberContact>)> {
    let rows: Vec<PartyListingRow> = db::query!(
        "SELECT l.id AS id, l.title AS title, l.author_id AS author_id
           FROM listing l
          WHERE l.status <> 'draft'
            AND l.id IN (SELECT id FROM listing WHERE party_id = {party_id}
                         UNION ALL
                         SELECT listing_id FROM listing_response WHERE party_id = {party_id})
          ORDER BY l.opened_at DESC"
    )
    .select_as()
    .await?;
    let mut contacts: Vec<MemberContact> = Vec::new();
    let mut put = |user_id: i64, contact: PartyContact| {
        contacts.retain(|known| known.user_id != user_id);
        contacts.push(MemberContact { user_id, contact });
    };
    for row in &rows {
        if row.author_id == viewer_id {
            let joined: Vec<ResponseRow> = db::default_connection()?
                .query(concat!(
                    "SELECT * FROM (",
                    response_select!("WHERE r.listing_id = $1"),
                    ") WHERE stage = 'joined' ORDER BY id"
                ))
                .bind(row.id)
                .select_as()
                .await?;
            for response in joined {
                put(
                    response.user_id,
                    party_contact(&response.contact, &response.discord, &response.email),
                );
            }
            continue;
        }
        if let Some(own) = own(row.id, viewer_id).await?
            && Stage::parse(&own.stage) == Stage::Joined
        {
            put(
                row.author_id,
                party_contact(&own.author_contact, &own.author_discord, &own.author_email),
            );
        }
    }
    let listings = rows
        .into_iter()
        .map(|row| PartyListing {
            id: row.id,
            title: row.title,
        })
        .collect();
    Ok((listings, contacts))
}
