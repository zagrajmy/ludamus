//! The rollout from Django to this server, sphere by sphere (`RELEASE.md`, Rollout).
//!
//! This server is the front door: it takes every public host, decides per request which backend
//! answers, and reverse-proxies to Django (`DJANGO_UPSTREAM`) when the answer is Django. Both
//! read and write the same database and the same `django_session`, so a person keeps their
//! sign-in whichever backend serves the sphere they are on.
//!
//! Who decides, strongest first: `ROLLOUT_FORCE`, a maintainer's signed cookie on that host
//! ([`cookie`]), `PostHog`'s `rust-backend` flag for the request's sphere ([`flag`]), then
//! `ROLLOUT_DEFAULT`. Some paths never reach that ladder: this server's own (`/healthz/`, its
//! build assets, `/rollout/`), and the callers with no person to bucket (webhooks, MCP, the
//! chat Worker), which one setting, `ROLLOUT_HOOKS`, hands to one backend.

pub mod cookie;
pub mod flag;
pub(crate) mod page;
mod proxy;

use std::collections::HashMap;
use std::sync::RwLock;
use std::time::Duration;

use laravel::config::Section;
use laravel::db;
use laravel::http::{Middleware, Next};
use laravel::prelude::*;

/// Which server answers a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    Rust,
    Django,
}

impl Backend {
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Rust => "rust",
            Self::Django => "django",
        }
    }

    #[must_use]
    pub fn named(name: &str) -> Option<Self> {
        match name.trim() {
            "rust" => Some(Self::Rust),
            "django" => Some(Self::Django),
            _ => None,
        }
    }
}

/// Why a request went to its backend: the `rollout_reason` of its wide event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// `ROLLOUT_FORCE`, or no Django to proxy to.
    Force,
    /// The maintainer's own cookie on this host.
    Cookie,
    /// `PostHog`'s flag for the request's sphere.
    Flag,
    /// `ROLLOUT_DEFAULT`: no sphere, no flag, or no definitions yet.
    Default,
    /// The path's class has a fixed owner (`ROLLOUT_HOOKS`, or this server's own paths).
    Route,
}

impl Reason {
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Force => "force",
            Self::Cookie => "cookie",
            Self::Flag => "flag",
            Self::Default => "default",
            Self::Route => "route",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Decision {
    pub backend: Backend,
    pub reason: Reason,
}

/// The callers with no person, and so no sphere membership, to decide by.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hook {
    /// Stripe's Connect and billing webhooks.
    Stripe,
    /// The MCP endpoints, their OAuth endpoints and discovery documents, and the token page.
    Mcp,
    /// What the chat Worker calls: the unread-mentions digest.
    Parley,
    /// Inbound mail: calendar replies and staff mail.
    Mail,
}

impl Hook {
    const ALL: [Self; 4] = [Self::Stripe, Self::Mcp, Self::Parley, Self::Mail];

    const fn name(self) -> &'static str {
        match self {
            Self::Stripe => "stripe",
            Self::Mcp => "mcp",
            Self::Parley => "parley",
            Self::Mail => "mail",
        }
    }

    /// The class `path` belongs to, if it is one of the person-less ones.
    #[must_use]
    pub fn of(path: &str) -> Option<Self> {
        if path.starts_with("/hooks/stripe/") {
            Some(Self::Stripe)
        } else if path.starts_with("/hooks/") {
            Some(Self::Mail)
        } else if path == "/mcp" || path.starts_with("/mcp/") || path.starts_with("/.well-known/oauth-") {
            Some(Self::Mcp)
        } else if path == "/parley/mentions/" {
            Some(Self::Parley)
        } else {
            None
        }
    }
}

/// The paths only this server has: its health check, its build assets and the maintainer's
/// rollout page. They are never proxied, whatever is forced.
#[must_use]
pub fn is_own(path: &str) -> bool {
    path == "/healthz/" || path == "/up" || path.starts_with("/build/") || path.starts_with("/rollout/")
}

/// The paths only Django has: its admin, which is not ported (RELEASE.md, Dropped on purpose),
/// and the admin's own static files. While Django is there they go to it, whatever is forced.
#[must_use]
pub fn is_djangos(path: &str) -> bool {
    path == "/admin" || path.starts_with("/admin/") || path.starts_with("/static/admin/")
}

#[derive(Clone, Section)]
pub(crate) struct Rollout {
    #[env("DJANGO_UPSTREAM")]
    pub(crate) upstream: String,
    #[env("DJANGO_UPSTREAM_TIMEOUT_MS", default = "60000")]
    pub(crate) upstream_timeout_ms: String,
    #[env("DJANGO_UPSTREAM_MAX_WAITING", default = "1024")]
    pub(crate) upstream_max_waiting: String,
    #[env("ROLLOUT_FORCE")]
    pub(crate) force: String,
    #[env("ROLLOUT_DEFAULT", default = "django")]
    pub(crate) fallback: String,
    #[env("ROLLOUT_HOOKS", default = "django")]
    pub(crate) hooks: String,
    #[env("ROLLOUT_SWEEPS")]
    pub(crate) sweeps: String,
    #[env("POSTHOG_FEATURE_FLAGS_KEY")]
    pub(crate) flags_key: String,
    #[env("ROLLOUT_POLL_SECONDS", default = "30")]
    pub(crate) poll_seconds: String,
}

/// How often the tick runs: `PostHog`'s own SDKs poll flag definitions every thirty seconds.
#[must_use]
pub(crate) fn poll_interval(config: &laravel::config::Config) -> laravel::time::SignedDuration {
    let seconds = config
        .get::<Rollout>()
        .and_then(|settings| settings.poll_seconds.trim().parse::<i64>().ok())
        .filter(|seconds| *seconds > 0)
        .unwrap_or(30);
    laravel::time::SignedDuration::from_secs(seconds)
}

/// The rollout's settings, read: what the ladder in [`decide`] works from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// Django's internal URL; without one there is nothing to proxy to and every request is
    /// this server's.
    pub upstream: Option<String>,
    pub force: Option<Backend>,
    pub fallback: Backend,
    /// The person-less classes this server answers; Django answers the rest.
    pub hooks: Vec<Hook>,
}

/// `ROLLOUT_HOOKS`: `django` (none here), `rust` (all here), or the classes this server takes.
fn hooks(setting: &str) -> Result<Vec<Hook>, String> {
    match setting.trim() {
        "" | "django" => Ok(Vec::new()),
        "rust" => Ok(Hook::ALL.to_vec()),
        listed => listed
            .split(',')
            .map(str::trim)
            .map(|name| {
                Hook::ALL
                    .into_iter()
                    .find(|hook| hook.name() == name)
                    .ok_or_else(|| name.to_owned())
            })
            .collect(),
    }
}

fn timeout(setting: &str) -> Option<Duration> {
    setting
        .trim()
        .parse::<u64>()
        .ok()
        .filter(|millis| *millis > 0)
        .map(Duration::from_millis)
}

/// What is wrong with the rollout's variables, by name: `get` reads one, unset or blank as `None`.
#[must_use]
pub fn problems(get: impl Fn(&str) -> Option<String>) -> Vec<String> {
    let mut problems = Vec::new();
    let upstream = get("DJANGO_UPSTREAM");
    if let Some(url) = &upstream
        && !(url.starts_with("http://") || url.starts_with("https://"))
    {
        problems.push("DJANGO_UPSTREAM must be an http:// or https:// URL".to_owned());
    }
    for key in ["ROLLOUT_FORCE", "ROLLOUT_DEFAULT", "ROLLOUT_SWEEPS"] {
        if let Some(value) = get(key)
            && Backend::named(&value).is_none()
        {
            problems.push(format!("{key} must be one of django, rust, not '{value}'."));
        }
    }
    if let Some(value) = get("ROLLOUT_HOOKS")
        && let Err(unknown) = hooks(&value)
    {
        problems.push(format!(
            "ROLLOUT_HOOKS must be django, rust, or a list of stripe, mcp, parley, mail, not '{unknown}'."
        ));
    }
    for key in [
        "DJANGO_UPSTREAM_TIMEOUT_MS",
        "DJANGO_UPSTREAM_MAX_WAITING",
        "ROLLOUT_POLL_SECONDS",
    ] {
        if let Some(value) = get(key)
            && timeout(&value).is_none()
        {
            problems.push(format!("{key} must be a whole number above 0"));
        }
    }
    if upstream.is_none() {
        let force = get("ROLLOUT_FORCE").and_then(|value| Backend::named(&value));
        if force == Some(Backend::Django) {
            problems
                .push("ROLLOUT_FORCE=django needs DJANGO_UPSTREAM: there is no Django to send requests to".to_owned());
        }
        if get("ROLLOUT_SWEEPS").and_then(|value| Backend::named(&value)) == Some(Backend::Django) {
            problems.push(
                "ROLLOUT_SWEEPS=django needs DJANGO_UPSTREAM: without Django no one would run the sweeps".to_owned(),
            );
        }
    }
    problems
}

impl Rollout {
    fn plan(&self) -> Plan {
        let upstream = self.upstream.trim().trim_end_matches('/');
        Plan {
            upstream: (!upstream.is_empty()).then(|| upstream.to_owned()),
            force: Backend::named(&self.force),
            fallback: Backend::named(&self.fallback).unwrap_or(Backend::Django),
            hooks: hooks(&self.hooks).unwrap_or_default(),
        }
    }
}

/// What [`decide`] knows about one request.
#[derive(Debug, Clone, Copy)]
pub struct Facts<'a> {
    pub path: &'a str,
    /// The maintainer's cookie on this host, when its signature holds.
    pub cookie: Option<Backend>,
    /// The sphere the host serves, when it serves one.
    pub sphere: Option<flag::Entity<'a>>,
}

/// Which backend answers a request, and why.
#[must_use]
pub fn decide(plan: &Plan, flag: Option<&flag::Flag>, facts: &Facts<'_>) -> Decision {
    let by = |backend, reason| Decision { backend, reason };
    if plan.upstream.is_none() {
        return by(Backend::Rust, Reason::Force);
    }
    if is_own(facts.path) {
        return by(Backend::Rust, Reason::Route);
    }
    if is_djangos(facts.path) {
        return by(Backend::Django, Reason::Route);
    }
    if let Some(forced) = plan.force {
        return by(forced, Reason::Force);
    }
    if let Some(hook) = Hook::of(facts.path) {
        let owner = if plan.hooks.contains(&hook) {
            Backend::Rust
        } else {
            Backend::Django
        };
        return by(owner, Reason::Route);
    }
    if let Some(chosen) = facts.cookie {
        return by(chosen, Reason::Cookie);
    }
    if let (Some(flag), Some(sphere)) = (flag, facts.sphere) {
        let backend = if flag.enabled(sphere) {
            Backend::Rust
        } else {
            Backend::Django
        };
        return by(backend, Reason::Flag);
    }
    by(plan.fallback, Reason::Default)
}

/// What the background tick keeps for the requests: every sphere's id by its host, and the
/// flag's last good definition.
struct State {
    spheres: Option<HashMap<String, i64>>,
    flag: Option<flag::Flag>,
}

static STATE: RwLock<State> = RwLock::new(State {
    spheres: None,
    flag: None,
});

fn settings() -> Option<Rollout> {
    laravel::config().get::<Rollout>().cloned()
}

/// Whether this server runs the periodic sweeps. With Django behind it, Django's DBOS schedule
/// runs them until `ROLLOUT_SWEEPS=rust`; with no Django they are this server's.
#[must_use]
pub(crate) fn sweeps_run_here() -> bool {
    settings().is_none_or(|settings| {
        Backend::named(&settings.sweeps)
            .map_or_else(|| settings.upstream.trim().is_empty(), |owner| owner == Backend::Rust)
    })
}

#[derive(db::FromRow)]
struct Host {
    domain: String,
    id: i64,
}

async fn load_spheres() -> laravel::Result<HashMap<String, i64>> {
    let hosts: Vec<Host> = db::query!(
        "SELECT django_site.domain AS domain, sphere.id AS id
         FROM sphere JOIN django_site ON django_site.id = sphere.site_id"
    )
    .select_as()
    .await?;
    Ok(hosts.into_iter().map(|host| (host.domain, host.id)).collect())
}

async fn refresh_spheres() -> laravel::Result<()> {
    let spheres = load_spheres().await?;
    if let Ok(mut state) = STATE.write() {
        state.spheres = Some(spheres);
    }
    Ok(())
}

/// The sphere `host` serves. The first request loads the list; the tick keeps it fresh.
async fn sphere_of(host: &str) -> Option<i64> {
    let loaded = STATE.read().is_ok_and(|state| state.spheres.is_some());
    if !loaded && let Err(error) = refresh_spheres().await {
        tracing::warn!(%error, "the rollout could not list the spheres");
    }
    STATE
        .read()
        .ok()
        .and_then(|state| state.spheres.as_ref().and_then(|spheres| spheres.get(host).copied()))
}

/// Asks `PostHog` for the flag's definition and keeps it. A failed poll, or a definition this
/// server does not evaluate, keeps the last good one; a project without the flag has none.
async fn poll(settings: &Rollout) {
    let deployment = crate::deployment::settings();
    let answer = laravel::http::client::get(format!(
        "{}/api/feature_flag/local_evaluation/",
        deployment.posthog_host.trim_end_matches('/')
    ))
    .query([("token", deployment.posthog_api_key.as_str())])
    .token(&settings.flags_key)
    .timeout(laravel::time::SignedDuration::from_secs(10))
    .await;
    let parsed = match answer {
        Ok(answer) if answer.successful() => answer
            .json::<serde_json::Value>()
            .map_err(|error| error.to_string())
            .and_then(|body| flag::parse(&body)),
        Ok(answer) => Err(format!("PostHog answered {}", answer.status().as_u16())),
        Err(error) => Err(error.to_string()),
    };
    match parsed {
        Ok(definition) => {
            if let Ok(mut state) = STATE.write() {
                state.flag = definition;
            }
        }
        Err(problem) => tracing::warn!(problem, "the rollout flag was not refreshed; the last good one stays"),
    }
}

/// The rollout's background tick: the sphere list, and the flag's definition when a flag can
/// decide anything.
///
/// # Errors
///
/// Returns the database's error from listing the spheres.
pub(crate) async fn tick() -> laravel::Result<()> {
    let Some(settings) = settings() else {
        return Ok(());
    };
    let plan = settings.plan();
    if plan.upstream.is_none() {
        return Ok(());
    }
    refresh_spheres().await?;
    if plan.force.is_none() && !settings.flags_key.trim().is_empty() {
        poll(&settings).await;
    }
    Ok(())
}

/// Django's `request.get_host()` for the request as it arrived: in production the proxy's
/// `X-Forwarded-Host` when it sends one, else `Host`.
fn host_of(request: &Request) -> String {
    let forwarded = crate::deployment::is_production()
        .then(|| request.header("x-forwarded-host"))
        .flatten();
    forwarded
        .or_else(|| request.header("host"))
        .unwrap_or_default()
        .to_owned()
}

/// What this server would do with a request, and what it knows about it: for the middleware and
/// for the maintainer's page.
pub(crate) struct Verdict {
    pub(crate) decision: Decision,
    pub(crate) host: String,
    pub(crate) sphere_id: Option<i64>,
    plan: Plan,
    timeout: Duration,
    /// How many proxied requests may wait for Django's answer at once.
    waiting: usize,
}

pub(crate) async fn verdict(request: &Request) -> Option<Verdict> {
    let settings = settings()?;
    let plan = settings.plan();
    let host = host_of(request);
    let path = request.uri().path();
    // NOTE: without Django nothing is decided, so nothing is looked up.
    let sphere_id = if plan.upstream.is_some() {
        sphere_of(&host).await
    } else {
        None
    };
    let secret = laravel::config()
        .get::<crate::django_session::Django>()
        .map_or_else(String::new, |django| django.secret_key.clone());
    let now = laravel::time::Timestamp::now().as_second();
    let cookie = request
        .cookie(cookie::NAME)
        .and_then(|value| cookie::read(&value, &secret, now));
    let facts = Facts {
        path,
        cookie,
        sphere: sphere_id.map(|id| flag::Entity { id, host: &host }),
    };
    let decision = STATE.read().map_or_else(
        |_| decide(&plan, None, &facts),
        |state| decide(&plan, state.flag.as_ref(), &facts),
    );
    Some(Verdict {
        decision,
        host,
        sphere_id,
        timeout: timeout(&settings.upstream_timeout_ms).unwrap_or(Duration::from_secs(60)),
        waiting: settings
            .upstream_max_waiting
            .trim()
            .parse()
            .ok()
            .filter(|limit| *limit > 0)
            .unwrap_or(proxy::MAX_WAITING),
        plan,
    })
}

/// The response header naming the backend that answered, set while there is a Django to proxy to.
const SERVED_BY: &str = "x-served-by";

/// The front door: sends a request to Django before anything of this server's stack touches it
/// (no session, no CSRF check, no body limit, no body read), or lets it in.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct FrontDoor;

impl Middleware for FrontDoor {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let Some(verdict) = verdict(&request).await else {
            return Ok(next.run(request).await);
        };
        crate::wide_event::annotate(&request, "backend", verdict.decision.backend.name());
        crate::wide_event::annotate(&request, "rollout_reason", verdict.decision.reason.name());
        let Some(upstream) = verdict.plan.upstream.as_deref() else {
            return Ok(next.run(request).await);
        };
        let mut response = match verdict.decision.backend {
            Backend::Django => {
                // NOTE: Django names the sphere and the person in its own event; this one keeps the
                // sphere so the two backends compare per sphere.
                crate::wide_event::annotate(&request, "sphere_id", verdict.sphere_id);
                let to = proxy::Django {
                    upstream,
                    host: &verdict.host,
                    timeout: verdict.timeout,
                    waiting: verdict.waiting,
                };
                proxy::forward(request, &to).await?
            }
            Backend::Rust => next.run(request).await,
        };
        // While two backends share the hosts, every answer says which one made it.
        response.headers_mut().insert(
            SERVED_BY,
            laravel::http::HeaderValue::from_static(verdict.decision.backend.name()),
        );
        Ok(response)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(force: Option<Backend>, fallback: Backend, hooks: &[Hook]) -> Plan {
        Plan {
            upstream: Some("http://django:8000".to_owned()),
            force,
            fallback,
            hooks: hooks.to_vec(),
        }
    }

    fn facts<'a>(path: &'a str, cookie: Option<Backend>, sphere: Option<flag::Entity<'a>>) -> Facts<'a> {
        Facts { path, cookie, sphere }
    }

    const COUNCIL: flag::Entity<'static> = flag::Entity {
        id: 7,
        host: "council.zagrajmy.net",
    };
    const GUILD: flag::Entity<'static> = flag::Entity {
        id: 8,
        host: "guild.zagrajmy.net",
    };

    fn council_on() -> flag::Flag {
        let answer = serde_json::json!({"flags": [{"key": "rust-backend", "active": true, "filters": {"groups": [
            {"properties": [{"key": "sphere_host", "value": ["council.zagrajmy.net"], "operator": "exact", "type": "person"}],
             "rollout_percentage": 100}
        ]}}]});
        flag::parse(&answer)
            .ok()
            .flatten()
            .unwrap_or_else(|| panic!("the flag parses"))
    }

    fn decided(backend: Backend, reason: Reason) -> Decision {
        Decision { backend, reason }
    }

    #[test]
    fn without_django_every_request_is_this_servers() {
        let alone = Plan {
            upstream: None,
            ..plan(Some(Backend::Django), Backend::Django, &[])
        };
        assert_eq!(
            decide(&alone, None, &facts("/events/", Some(Backend::Django), Some(COUNCIL))),
            decided(Backend::Rust, Reason::Force)
        );
    }

    #[test]
    fn the_flag_decides_per_sphere() {
        let plan = plan(None, Backend::Django, &[]);
        let flag = council_on();
        assert_eq!(
            decide(&plan, Some(&flag), &facts("/events/", None, Some(COUNCIL))),
            decided(Backend::Rust, Reason::Flag)
        );
        assert_eq!(
            decide(&plan, Some(&flag), &facts("/events/", None, Some(GUILD))),
            decided(Backend::Django, Reason::Flag)
        );
    }

    #[test]
    fn force_beats_the_cookie_which_beats_the_flag_which_beats_the_default() {
        let flag = council_on();
        let chosen = facts("/events/", Some(Backend::Django), Some(COUNCIL));
        assert_eq!(
            decide(&plan(Some(Backend::Rust), Backend::Django, &[]), Some(&flag), &chosen),
            decided(Backend::Rust, Reason::Force)
        );
        assert_eq!(
            decide(&plan(None, Backend::Rust, &[]), Some(&flag), &chosen),
            decided(Backend::Django, Reason::Cookie)
        );
        assert_eq!(
            decide(
                &plan(None, Backend::Rust, &[]),
                None,
                &facts("/events/", None, Some(COUNCIL))
            ),
            decided(Backend::Rust, Reason::Default)
        );
    }

    #[test]
    fn a_host_without_a_sphere_follows_the_default() {
        let flag = council_on();
        assert_eq!(
            decide(&plan(None, Backend::Django, &[]), Some(&flag), &facts("/", None, None)),
            decided(Backend::Django, Reason::Default)
        );
    }

    #[test]
    fn this_servers_own_paths_are_never_proxied() {
        let forced = plan(Some(Backend::Django), Backend::Django, &[]);
        for path in ["/healthz/", "/build/assets/app-1a2b.js", "/rollout/"] {
            assert_eq!(
                decide(&forced, None, &facts(path, None, None)),
                decided(Backend::Rust, Reason::Route),
                "{path}"
            );
        }
    }

    #[test]
    fn djangos_admin_stays_with_django_even_when_rust_is_forced() {
        let forced = plan(Some(Backend::Rust), Backend::Rust, &[]);
        for path in ["/admin", "/admin/auth/user/", "/static/admin/css/base.css"] {
            assert_eq!(
                decide(&forced, Some(&council_on()), &facts(path, None, Some(COUNCIL))),
                decided(Backend::Django, Reason::Route),
                "{path}"
            );
        }
        assert_eq!(
            decide(&forced, None, &facts("/administration/", None, Some(COUNCIL))),
            decided(Backend::Rust, Reason::Force)
        );
    }

    #[test]
    fn a_person_less_caller_has_one_owner_whatever_the_sphere_and_cookie_say() {
        let flag = council_on();
        let django_owns = plan(None, Backend::Rust, &[]);
        let rust_owns_stripe = plan(None, Backend::Django, &[Hook::Stripe]);
        for path in [
            "/hooks/stripe/connect",
            "/hooks/stripe/billing",
            "/hooks/calendar-replies",
            "/hooks/staff-mail",
            "/mcp",
            "/mcp/organizer/",
            "/mcp/oauth/token/",
            "/.well-known/oauth-authorization-server",
            "/parley/mentions/",
        ] {
            assert_eq!(
                decide(
                    &django_owns,
                    Some(&flag),
                    &facts(path, Some(Backend::Rust), Some(COUNCIL))
                ),
                decided(Backend::Django, Reason::Route),
                "{path}"
            );
        }
        assert_eq!(
            decide(&rust_owns_stripe, None, &facts("/hooks/stripe/billing", None, None)),
            decided(Backend::Rust, Reason::Route)
        );
        assert_eq!(
            decide(&rust_owns_stripe, None, &facts("/hooks/calendar-replies", None, None)),
            decided(Backend::Django, Reason::Route)
        );
        assert_eq!(
            decide(
                &plan(Some(Backend::Rust), Backend::Django, &[]),
                None,
                &facts("/mcp/", None, None)
            ),
            decided(Backend::Rust, Reason::Force)
        );
    }

    #[test]
    fn the_chat_a_person_opens_follows_their_sphere() {
        let flag = council_on();
        assert_eq!(
            decide(
                &plan(None, Backend::Django, &[]),
                Some(&flag),
                &facts("/parley/bootstrap/", None, Some(COUNCIL))
            ),
            decided(Backend::Rust, Reason::Flag)
        );
    }

    #[test]
    fn a_setting_that_cannot_be_honoured_is_named() {
        let env = |vars: &'static [(&'static str, &'static str)]| {
            move |key: &str| {
                vars.iter()
                    .find(|(name, _)| *name == key)
                    .map(|(_, value)| (*value).to_owned())
            }
        };
        assert_eq!(problems(env(&[])), Vec::<String>::new());
        assert_eq!(
            problems(env(&[
                ("DJANGO_UPSTREAM", "http://django:8000"),
                ("ROLLOUT_FORCE", "django"),
                ("ROLLOUT_HOOKS", "stripe, mail"),
                ("ROLLOUT_SWEEPS", "django"),
            ])),
            Vec::<String>::new()
        );
        let found = problems(env(&[
            ("DJANGO_UPSTREAM", "django:8000"),
            ("ROLLOUT_FORCE", "laravel"),
            ("ROLLOUT_HOOKS", "stripe,webhooks"),
            ("DJANGO_UPSTREAM_TIMEOUT_MS", "soon"),
        ]));
        assert_eq!(found.len(), 4, "{found:?}");
        let alone = problems(env(&[("ROLLOUT_FORCE", "django"), ("ROLLOUT_SWEEPS", "django")]));
        assert_eq!(alone.len(), 2, "{alone:?}");
    }
}
