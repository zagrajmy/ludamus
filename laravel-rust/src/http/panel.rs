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
}

/// The sphere's live events, newest first, for the sidebar's picker.
async fn sphere_events(sphere_id: i64) -> laravel::Result<Vec<EventOption>> {
    db::query!(
        "SELECT id, slug, name FROM event
         WHERE sphere_id = {sphere_id} AND deleted_at IS NULL ORDER BY start_time DESC, id DESC"
    )
    .select_as()
    .await
}

/// Django's `PanelAccessMixin`: the sphere's panel without an event in the URL.
pub(crate) struct SpherePanel {
    pub(crate) context: Context,
}

impl SpherePanel {
    pub(crate) async fn load(request: &Request, writes: bool) -> laravel::Result<Result<Self, Refusal>> {
        let context = Context::load(request).await?;
        Ok(admit(request, context, writes)?.map(|(context, _)| Self { context }))
    }

    pub(crate) async fn events(&self) -> laravel::Result<Vec<EventOption>> {
        sphere_events(self.context.sphere.id).await
    }

    pub(crate) async fn chrome(&self) -> laravel::Result<Chrome> {
        Ok(Chrome {
            events: self.events().await?,
            event: None,
            parley_moderates: crate::http::handlers::parley::moderates(&self.context).await?,
        })
    }

    #[must_use]
    pub(crate) fn t(&self, msgid: &str) -> String {
        self.context.locale.t(msgid)
    }
}

/// Any sphere role reads a panel page; changing something takes the manager role
/// (Django's `PANEL_WRITE` capability), and a superuser holds both.
fn admit(request: &Request, context: Context, writes: bool) -> laravel::Result<Result<(Context, i64), Refusal>> {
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
    if writes && !viewer.is_superuser && viewer.sphere_role.as_deref() != Some(MANAGER_ROLE) {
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
                "/crowd/auth0/do/login?next={}",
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
    pub(crate) async fn load(request: &Request, slug: &str, writes: bool) -> laravel::Result<Result<Self, Refusal>> {
        let context = Context::load(request).await?;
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

#[laravel::input]
pub(crate) struct NextInput {
    next: Option<String>,
}

/// Django's `safe_next_url`: a same-site path from the form, else `fallback`.
pub(crate) fn safe_next(request: &Request, fallback: String) -> String {
    let next = request.parse::<NextInput>().ok().and_then(|input| input.next);
    next.filter(|path| path.starts_with('/') && !path.starts_with("//"))
        .unwrap_or(fallback)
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
