//! Django's `EventPanelMixin`: who may open an event's panel pages, the event the URL
//! names (scoped to the sphere the host serves), and the chrome every panel page renders.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::shell::{Shell, set_title, shell};

const MANAGER_ROLE: &str = "manager";

/// Who may change something on a panel page (Django's `write_capability`): nobody but a
/// superuser on a read-only page, the manager for `PANEL_WRITE`, and the manager or a comms
/// member for `ERRATUM_ACK`.
#[derive(Clone, Copy)]
pub(crate) enum Writes {
    Not,
    Manager,
    Errata,
    /// The manager on any method: a GET that changes something, such as the address Stripe
    /// sends the browser back to (Django's `_ManagerOnlyMixin`).
    ManagerOnAnyMethod,
}

impl From<bool> for Writes {
    fn from(writes: bool) -> Self {
        if writes { Self::Manager } else { Self::Not }
    }
}

impl Writes {
    fn admits(self, role: Option<&str>) -> bool {
        match self {
            Self::Not => true,
            Self::Manager | Self::ManagerOnAnyMethod => role == Some(MANAGER_ROLE),
            Self::Errata => matches!(role, Some(MANAGER_ROLE | "comms")),
        }
    }
}

/// A row's id and the name a select or list shows for it.
#[derive(Serialize, TS, db::FromRow)]
#[ts(export)]
pub(crate) struct Named {
    pub(crate) id: i64,
    pub(crate) name: String,
}

/// A value and the label a select shows for it.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct Choice {
    pub(crate) value: String,
    pub(crate) label: String,
}

#[derive(Clone, Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EventOption {
    pub(crate) id: i64,
    pub(crate) slug: String,
    pub(crate) name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SphereChrome")]
pub(crate) struct Chrome {
    events: Vec<EventOption>,
    event: Option<EventOption>,
    // Django's `PARLEY_MODERATES`: the sidebar links the chat moderation page.
    parley_moderates: bool,
    // What the page header shows of the event unless a page puts its own actions there.
    event_status: Option<EventStatus>,
}

/// Django's default `header_actions` in `panel/base.html`: the event's dates and whether its
/// call for proposals is open.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EventStatus {
    // `d M Y`, or `d M - d M Y` when the event ends on another day.
    dates: String,
    proposals_open: bool,
}

#[derive(db::FromRow)]
struct EventStatusRow {
    start_time: crate::stamp::Stamp,
    end_time: crate::stamp::Stamp,
    proposals_open: bool,
}

async fn event_status(context: &Context, event_id: i64) -> laravel::Result<Option<EventStatus>> {
    let now = context.now_stored();
    // Django's `is_proposal_active`: the event's pages can be opened and the call's dates have come.
    let row: Option<EventStatusRow> = db::query!(
        "SELECT start_time, end_time,
                ((publication_time IS NOT NULL AND publication_time <= {now}) OR visibility = 'unlisted')
                  AND proposal_start_time IS NOT NULL AND proposal_end_time IS NOT NULL
                  AND proposal_start_time <= {now} AND {now} <= proposal_end_time AS proposals_open
         FROM event WHERE id = {event_id}"
    )
    .select_one_as()
    .await?;
    Ok(row.and_then(|row| {
        let start = context.local(&row.start_time)?;
        let end = context.local(&row.end_time)?;
        let day = |at| crate::dates::render(context.locale, at, "d M Y");
        let dates = if start.date() == end.date() {
            day(&start)
        } else {
            format!(
                "{} - {}",
                crate::dates::render(context.locale, &start, "d M"),
                day(&end)
            )
        };
        Some(EventStatus {
            dates,
            proposals_open: row.proposals_open,
        })
    }))
}

/// The sphere's live events, newest first, for the sidebar's picker. Two events starting at
/// the same moment come in the order they were made, as Django's `list_by_sphere` returns them.
async fn sphere_events(sphere_id: i64) -> laravel::Result<Vec<EventOption>> {
    db::query!(
        "SELECT id, slug, name FROM event
         WHERE sphere_id = {sphere_id} AND deleted_at IS NULL ORDER BY start_time DESC, id"
    )
    .select_as()
    .await
}

/// Django's `PanelAccessMixin`: the sphere's panel without an event in the URL.
pub(crate) struct SpherePanel {
    pub(crate) context: Context,
}

impl SpherePanel {
    pub(crate) async fn load(request: &Request, writes: impl Into<Writes>) -> laravel::Result<Result<Self, Refusal>> {
        let context = Context::load(request).await?;
        Ok(admit(request, context, writes.into())?.map(|(context, _)| Self { context }))
    }

    pub(crate) async fn events(&self) -> laravel::Result<Vec<EventOption>> {
        sphere_events(self.context.sphere.id).await
    }

    pub(crate) async fn chrome(&self) -> laravel::Result<Chrome> {
        // Django's `sphere_sidebar_context`: the sidebar's event links point at the newest event.
        let events = self.events().await?;
        let event = events.first().cloned();
        let event_status = match &event {
            Some(event) => event_status(&self.context, event.id).await?,
            None => None,
        };
        Ok(Chrome {
            events,
            event,
            parley_moderates: crate::http::handlers::parley::moderates(&self.context).await?,
            event_status,
        })
    }

    #[must_use]
    pub(crate) fn t(&self, msgid: &str) -> String {
        self.context.locale.t(msgid)
    }
}

/// Any sphere role reads a panel page; changing something takes the manager role
/// (Django's `PANEL_WRITE` capability), and a superuser holds both.
fn admit(request: &Request, context: Context, writes: Writes) -> laravel::Result<Result<(Context, i64), Refusal>> {
    let Some(viewer) = context.viewer.as_ref() else {
        let next = context
            .query
            .as_ref()
            .map_or_else(|| context.path.clone(), |query| format!("{}?{query}", context.path));
        return Ok(Err(Refusal::SignIn(next)));
    };
    let reads = viewer.is_superuser || viewer.sphere_role.is_some();
    if !reads {
        let message = context
            .locale
            .t("You don't have permission to access the backoffice panel.");
        return refuse(message, "/").map(Err);
    }
    // Django's `passes_panel_access`: a safe method reads, whatever the page's write asks for.
    let asked = if request.method().is_safe() && !matches!(writes, Writes::ManagerOnAnyMethod) {
        Writes::Not
    } else {
        writes
    };
    if !viewer.is_superuser && !asked.admits(viewer.sphere_role.as_deref()) {
        let message = context
            .locale
            .t("Your role can read the panel, but not make changes here.");
        let back = crate::http::handlers::auth0::same_site_referer(request).unwrap_or_else(|| "/".to_owned());
        return refuse(message, &back).map(Err);
    }
    let user_id = viewer.id;
    Ok(Ok((context, user_id)))
}

pub(crate) struct Panel {
    pub(crate) context: Context,
    pub(crate) event: EventOption,
    pub(crate) user_id: i64,
}

/// Why a request does not reach the page: answered the way Django's mixins answer it.
pub(crate) enum Refusal {
    SignIn(String),
    Elsewhere(Response),
}

impl From<Refusal> for Response {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::SignIn(next) => Redirect::to(format!(
                "/crowd/login-required/?next={}",
                crate::http::shell::encode_next(&next)
            ))
            .into_response(),
            Refusal::Elsewhere(response) => response,
        }
    }
}

fn refuse(message: String, to: &str) -> laravel::Result<Refusal> {
    inertia::flash("error", message)?;
    Ok(Refusal::Elsewhere(Redirect::to(to.to_owned()).into_response()))
}

impl Panel {
    pub(crate) async fn load(
        request: &Request,
        slug: &str,
        writes: impl Into<Writes>,
    ) -> laravel::Result<Result<Self, Refusal>> {
        let context = Context::load(request).await?;
        let writes = writes.into();
        let (context, user_id) = match admit(request, context, writes)? {
            Ok(admitted) => admitted,
            Err(refusal) => return Ok(Err(refusal)),
        };
        let sphere_id = context.sphere.id;
        let event: Option<EventOption> = db::query!(
            "SELECT id, slug, name FROM event
             WHERE sphere_id = {sphere_id} AND slug = {slug} AND deleted_at IS NULL"
        )
        .select_one_as()
        .await?;
        let Some(event) = event else {
            let message = context.locale.t("Event not found.");
            return refuse(message, "/panel/").map(Err);
        };

        Ok(Ok(Self {
            context,
            event,
            user_id,
        }))
    }

    pub(crate) async fn shell(&self) -> laravel::Result<Shell> {
        shell(&self.context).await
    }

    pub(crate) async fn events(&self) -> laravel::Result<Vec<EventOption>> {
        sphere_events(self.context.sphere.id).await
    }

    pub(crate) async fn chrome(&self) -> laravel::Result<Chrome> {
        Ok(Chrome {
            events: sphere_events(self.context.sphere.id).await?,
            event: Some(self.event.clone()),
            parley_moderates: crate::http::handlers::parley::moderates(&self.context).await?,
            event_status: event_status(&self.context, self.event.id).await?,
        })
    }

    #[must_use]
    pub(crate) fn t(&self, msgid: &str) -> String {
        self.context.locale.t(msgid)
    }

    /// Django's panel `title_suffix`: the event takes the sphere's slot in the title, since
    /// it is what tells two panel tabs apart.
    pub(crate) fn set_title(&self, msgid: &str) {
        self.set_title_text(&self.t(msgid));
    }

    /// A title already in the reader's words, with the event after it as Django's panel
    /// `title_suffix` puts it.
    pub(crate) fn set_title_text(&self, title: &str) {
        set_title(&self.context, &format!("{title} • {}", self.event.name), false);
    }

    #[must_use]
    pub(crate) fn url(&self, rest: &str) -> String {
        format!("/panel/event/{}/{rest}", self.event.slug)
    }
}

pub(crate) fn guard(result: laravel::Result<Result<Panel, Refusal>>) -> laravel::Result<Result<Panel, Response>> {
    Ok(result?.map_err(Response::from))
}

/// Loads the panel for a handler, or returns the refusal's response from it.
macro_rules! panel {
    ($request:expr, $slug:expr, $writes:expr) => {
        match $crate::http::panel::guard($crate::http::panel::Panel::load(&$request, &$slug, $writes).await)? {
            Ok(panel) => panel,
            Err(response) => return Ok(response),
        }
    };
}
pub(crate) use panel;

/// Django's `PAGE_SIZES` and `DEFAULT_PAGE_SIZE` (`gates/web/django/pagination.py`).
const PAGE_SIZES: [i64; 4] = [10, 20, 50, 100];
const DEFAULT_PAGE_SIZE: i64 = 20;

/// Django's `components/_pagination.html` context: where this page sits in the history.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Pages {
    number: i64,
    count: i64,
    total: i64,
    per_page: i64,
    sizes: Vec<i64>,
}

/// Django's `Paginator.get_page`: a page that is no number is the first, one past the end the last.
pub(crate) fn pages(pairs: &[(String, String)], total: i64) -> Pages {
    let per_page = query_value(pairs, "page_size")
        .parse::<i64>()
        .ok()
        .filter(|size| PAGE_SIZES.contains(size))
        .unwrap_or(DEFAULT_PAGE_SIZE);
    let count = total
        .saturating_add(per_page.saturating_sub(1))
        .checked_div(per_page)
        .unwrap_or(1)
        .max(1);
    let number = query_value(pairs, "page")
        .parse::<i64>()
        .ok()
        .filter(|page| *page >= 1)
        .map_or(1, |page| page.min(count));
    Pages {
        number,
        count,
        total,
        per_page,
        sizes: PAGE_SIZES.to_vec(),
    }
}

impl Pages {
    #[must_use]
    pub(crate) const fn per_page(&self) -> i64 {
        self.per_page
    }

    /// How many rows the pages before this one hold.
    #[must_use]
    pub(crate) const fn offset(&self) -> i64 {
        self.number.saturating_sub(1).saturating_mul(self.per_page)
    }
}

#[laravel::input]
pub(crate) struct NextInput {
    next: Option<String>,
}

/// Django's `url_has_allowed_host_and_scheme` for a path: it starts with one slash and names
/// no host. Browsers read `\` as `/` and drop tabs and line breaks, so `/\host` and
/// `/<tab>/host` are another site's address, not a path.
pub(crate) fn is_same_site_path(path: &str) -> bool {
    let mut letters = path.chars();
    letters.next() == Some('/') && !matches!(letters.next(), Some('/' | '\\')) && !path.chars().any(char::is_control)
}

/// Django's `safe_next_url`: a same-site path from the form, else `fallback`.
pub(crate) fn safe_next(request: &Request, fallback: String) -> String {
    let next = request.parse::<NextInput>().ok().and_then(|input| input.next);
    next.filter(|path| is_same_site_path(path)).unwrap_or(fallback)
}

/// A query string's pairs in order, repeated keys kept (Django's `QueryDict.getlist`),
/// `+` and percent escapes decoded.
pub(crate) fn query_pairs(query: Option<&str>) -> Vec<(String, String)> {
    query
        .unwrap_or_default()
        .split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            (url_decode(key), url_decode(value))
        })
        .collect()
}

fn url_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while let Some(&byte) = bytes.get(index) {
        let escaped = bytes
            .get(index.saturating_add(1)..index.saturating_add(3))
            .and_then(|hex| std::str::from_utf8(hex).ok())
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match (byte, escaped) {
            (b'%', Some(value)) => {
                decoded.push(value);
                index = index.saturating_add(3);
            }
            (b'+', _) => {
                decoded.push(b' ');
                index = index.saturating_add(1);
            }
            _ => {
                decoded.push(byte);
                index = index.saturating_add(1);
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

/// The last value a query string gives `key`, trimmed; empty when it gives none.
pub(crate) fn query_value(pairs: &[(String, String)], key: &str) -> String {
    pairs
        .iter()
        .rev()
        .find(|(name, _)| name == key)
        .map_or_default(|(_, value)| value.trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::is_same_site_path;

    #[test]
    fn a_path_that_a_browser_reads_as_another_host_is_not_same_site() {
        for path in ["/", "/event/con/", "/panel/?next=/a", "/a\\b"] {
            assert!(is_same_site_path(path), "{path:?} stays on the site");
        }
        for path in [
            "",
            "event",
            "//evil.example",
            "/\\evil.example",
            "/\t/evil.example",
            "/\n/evil.example",
            "https://evil.example/",
        ] {
            assert!(!is_same_site_path(path), "{path:?} leaves the site");
        }
    }
}
