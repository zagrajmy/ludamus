//! Django's `gates/web/django/user/auth.py`: sign-in through `WorkOS` `AuthKit`, the age question a
//! first sign-in stops at, and sign-out. Every step reads and writes Django's own
//! `django_session` row and `sessionid` cookie, and keeps the pending signup and the `AuthKit`
//! session id under Django's keys, so a browser can move between this app and Django.
//!
//! Django keeps the OAuth state in its cache (`oauth_state:<state>`); here a session key holds
//! it, so the state is single-use and bound to the browser that started the sign-in. Sign-in
//! starts and ends on the root domain, so one backend sees both halves.

use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::json;
use ts_rs::TS;

use crate::accounts::{self, Claim, NewAccount};
use crate::django_session::{self, Django, LoginUser, SessionData};
use crate::http::context::{Context, parse_stored, stored};
use crate::http::forms::too_long;
use crate::http::handlers::crowd::fields;
use crate::http::handlers::crowd_privacy::AgeAnswer;
use crate::http::shell::{set_title, shell};
use crate::percent;
use crate::workos::{self, Authentication, WorkOS, looks_like_email};

pub(crate) const LOGIN_PATH: &str = "/crowd/auth/do/login";
const CALLBACK_PATH: &str = "/crowd/auth/do/login/callback";
const SIGNUP_AGE_PATH: &str = "/crowd/auth/signup/age";
const LOGOUT_REDIRECT_PATH: &str = "/crowd/auth/do/logout/redirect";
/// Django's `PENDING_SIGNUP_SESSION_KEY`.
const PENDING: &str = "pending_signup";
/// Django's `SESSION_ID_KEY`: the `AuthKit` session behind this sign-in, needed to end it.
const SESSION_ID: &str = "workos_session_id";
/// Django's `LOGOUT_TARGET_COOKIE`: the sphere to land on after `AuthKit`'s sign-out, since
/// `WorkOS` refuses sign-out return addresses that carry a query.
const LOGOUT_TARGET: &str = "logout_target";
/// Django's `LOGOUT_TARGET_MAX_AGE`.
const LOGOUT_TARGET_MAX_AGE_SECONDS: i64 = 300;
/// Django's `PENDING_SIGNUP_MAX_AGE`: an abandoned signup is not finished by the next person
/// at this browser.
const PENDING_MAX_AGE_SECONDS: i64 = 3600;
/// Django's `CACHE_TIMEOUT`, which bounds both the OAuth state and the age confirmation.
const STATE_MAX_AGE_SECONDS: i64 = 600;
const AGE_CONFIRMATION_SALT: &str = "crowd.age-confirmation";
/// Django's `MIN_ACCOUNT_AGE`.
const MIN_ACCOUNT_AGE: u8 = 13;
const NAME_MAX_LENGTH: usize = 255;

/// Where a visitor signs in and comes back from to `next`.
pub(crate) fn login_url(next: &str) -> String {
    format!("{LOGIN_PATH}?next={}", percent::path(next))
}

fn state_key(state: &str) -> String {
    format!("_state_workos_{state}")
}

fn secret() -> String {
    laravel::config().section::<Django>().secret_key.clone()
}

fn scheme(request: &Request) -> &'static str {
    crate::deployment::request_scheme(request)
}

fn host(request: &Request) -> String {
    request.header("host").unwrap_or_default().to_owned()
}

/// Django's `build_absolute_uri` for a path or an absolute URL.
fn absolute(request: &Request, location: &str) -> String {
    if location.starts_with("http://") || location.starts_with("https://") {
        return location.to_owned();
    }
    format!("{}://{}{location}", scheme(request), host(request))
}

/// The browser's Django session: its key (none until first saved) and its payload.
struct Store {
    key: Option<String>,
    data: SessionData,
}

impl Store {
    async fn open(request: &Request, now: i64) -> laravel::Result<Self> {
        let Some(key) = django_session::session_key(request) else {
            return Ok(Self {
                key: None,
                data: SessionData::new(),
            });
        };
        let data = django_session::load(&key, &secret(), &stored(timestamp(now))).await?;
        Ok(data.map_or_else(
            || Self {
                key: None,
                data: SessionData::new(),
            },
            |data| Self { key: Some(key), data },
        ))
    }

    /// Django's `SessionMiddleware` after a modified session: saved, and the cookie re-sent.
    async fn save(&mut self, now: i64) -> laravel::Result<String> {
        let key = self.key.clone().unwrap_or_else(django_session::new_session_key);
        django_session::save(&key, &self.data, &secret(), now).await?;
        self.key = Some(key.clone());
        Ok(django_session::cookie(&key, now))
    }

    fn take_str(&mut self, name: &str) -> String {
        self.data
            .remove(name)
            .and_then(|value| value.as_str().map(str::to_owned))
            .unwrap_or_default()
    }
}

fn timestamp(second: i64) -> laravel::time::Timestamp {
    laravel::time::Timestamp::from_second(second).unwrap_or(laravel::time::Timestamp::MIN)
}

fn iso(second: i64) -> String {
    timestamp(second).strftime("%Y-%m-%dT%H:%M:%S%.6f+00:00").to_string()
}

fn with_cookie(mut response: Response, cookie: &str) -> Response {
    if let Ok(value) = cookie.parse() {
        response.headers_mut().append("set-cookie", value);
    }
    response
}

fn redirect(location: String) -> Response {
    Redirect::to(location).into_response()
}

/// The parts of a URL Django's checks read, as `urllib.parse.urlsplit` finds them.
struct Split<'a> {
    scheme: String,
    netloc: &'a str,
    path_and_suffix: &'a str,
}

fn split(url: &str) -> Split<'_> {
    let (scheme, rest) = match url.split_once(':') {
        Some((head, tail))
            if head.chars().next().is_some_and(|first| first.is_ascii_alphabetic())
                && head
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')) =>
        {
            (head.to_ascii_lowercase(), tail)
        }
        _ => (String::new(), url),
    };
    let (netloc, path_and_suffix) = rest.strip_prefix("//").map_or(("", rest), |after| {
        let end = after.find(['/', '?', '#']).unwrap_or(after.len());
        after.split_at(end)
    });
    Split {
        scheme,
        netloc,
        path_and_suffix,
    }
}

/// One pass of Django's `_url_has_allowed_host_and_scheme`.
fn allowed_once(url: &str, allowed: &[&str], require_https: bool) -> bool {
    if url.starts_with("///") || url.chars().next().is_some_and(char::is_control) {
        return false;
    }
    let parts = split(url);
    if parts.netloc.is_empty() && !parts.scheme.is_empty() {
        return false;
    }
    let scheme = if parts.scheme.is_empty() && !parts.netloc.is_empty() {
        "http".to_owned()
    } else {
        parts.scheme
    };
    let scheme_ok = scheme.is_empty() || scheme == "https" || (!require_https && scheme == "http");
    (parts.netloc.is_empty() || allowed.contains(&parts.netloc)) && scheme_ok
}

/// Django's `url_has_allowed_host_and_scheme`, backslashes read as slashes too.
fn url_allowed(url: &str, allowed: &[&str], require_https: bool) -> bool {
    let url: String = url
        .trim()
        .chars()
        .filter(|c| !matches!(c, '\t' | '\r' | '\n'))
        .collect();
    !url.is_empty()
        && allowed_once(&url, allowed, require_https)
        && allowed_once(&url.replace('\\', "/"), allowed, require_https)
}

/// The page a form was sent from, when `Referer` names this host (or is a bare path), as
/// Django's `url_has_allowed_host_and_scheme(…, allowed_hosts={request.get_host()})` admits
/// it; anything else is left for the caller's fallback.
pub(crate) fn same_site_referer(request: &Request) -> Option<String> {
    let referer = request.header("referer")?;
    let host = host(request);
    url_allowed(referer, &[host.as_str()], scheme(request) == "https").then(|| referer.to_owned())
}

/// Django's `_is_safe_login_redirect`: the root domain or one of its subdomains.
fn safe_login_redirect(url: &str, root_domain: &str, require_https: bool) -> bool {
    let netloc = split(url).netloc;
    let mut allowed = vec![root_domain];
    if !netloc.is_empty() && (netloc == root_domain || netloc.ends_with(&format!(".{root_domain}"))) {
        allowed.push(netloc);
    }
    url_allowed(url, &allowed, require_https)
}

/// Django's `_HOSTNAME_RE`: dot-separated DNS labels and nothing else.
fn bare_hostname(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 253
        && value.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                && !label.starts_with('-')
                && !label.ends_with('-')
        })
}

#[laravel::query]
pub(crate) struct LoginQuery {
    next: Option<String>,
    screen_hint: Option<String>,
}

/// Django's `ClaimPageView.post`: the claim link's token waits in the session for the
/// callback, which turns the profile into the account that signs in, then to sign-in.
pub(crate) async fn sign_in_to_claim(request: &Request, token: &str, next: &str) -> laravel::Result<Response> {
    let now = laravel::now().timestamp().as_second();
    let mut store = Store::open(request, now).await?;
    store.data.insert("pending_claim_token".to_owned(), json!(token));
    let cookie = store.save(now).await?;
    // Django's `urlencode`, which escapes the slashes too.
    let login = format!("{LOGIN_PATH}?next={}", percent::component(next));
    Ok(with_cookie(redirect(login), &cookie))
}

/// Django's `LoginActionView`: a sign-in starts on the root domain, where the state is kept,
/// and goes on to `AuthKit`.
pub(crate) async fn login(Query(query): Query<LoginQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    // NOTE: a script cannot follow a redirect to another site. An Inertia visit gets the same
    // address to open as a page; any other script learns that it needs a sign-in.
    if request.header("x-inertia") == Some("true") {
        return Ok(inertia::location(absolute(&request, &context.full_path()))?.into_response());
    }
    if request.header("sec-fetch-mode").is_some_and(|mode| mode != "navigate") {
        return Err(laravel::abort(401));
    }
    let now = context.now.as_second();
    let root_domain = context.root_sphere.domain.clone();
    let secure = scheme(&request) == "https";
    let next = query
        .next
        .filter(|next| !next.is_empty() && safe_login_redirect(next, &root_domain, secure));
    let signup = query.screen_hint.as_deref() == Some("signup");
    if host(&request) != root_domain {
        let mut pairs: Vec<(&str, String)> = Vec::new();
        if let Some(next) = &next {
            pairs.push(("next", absolute(&request, next)));
        }
        if signup {
            pairs.push(("screen_hint", "signup".to_owned()));
        }
        let pairs: Vec<(&str, &str)> = pairs.iter().map(|(key, value)| (*key, value.as_str())).collect();
        let login_url = format!("{}://{root_domain}{LOGIN_PATH}", scheme(&request));
        let url = if pairs.is_empty() {
            login_url
        } else {
            format!("{login_url}?{}", workos::query(&pairs))
        };
        return Ok(redirect(url));
    }
    // Django's `token_urlsafe(32)`.
    let state = laravel::str::random(43);
    let callback = absolute(&request, CALLBACK_PATH);
    let mut store = Store::open(&request, now).await?;
    store
        .data
        .insert(state_key(&state), json!({"redirect_to": next, "created_at": iso(now)}));
    let cookie = store.save(now).await?;
    crate::note!(signup, "sign-in sent to AuthKit");
    let url = WorkOS::from_config().authorization_url(&callback, &state, signup);
    Ok(with_cookie(redirect(url), &cookie))
}

#[laravel::query]
pub(crate) struct CallbackQuery {
    state: Option<String>,
    code: Option<String>,
    error: Option<String>,
}

/// Django's `_resolve_oauth_state`: the state must be one this browser started, unused and
/// under ten minutes old; it is spent either way. Its value is the return address.
fn resolve_state(store: &mut Store, state: Option<&str>, now: i64) -> Result<String, &'static str> {
    let Some(state) = state.filter(|state| !state.is_empty()) else {
        return Err("Invalid authentication request: missing state parameter");
    };
    let Some(entry) = store.data.remove(&state_key(state)) else {
        return Err("Authentication session expired. Please try again.");
    };
    let created = entry
        .get("created_at")
        .and_then(serde_json::Value::as_str)
        .and_then(parse_stored)
        .ok_or("Invalid authentication state")?;
    if now.saturating_sub(created.as_second()) > STATE_MAX_AGE_SECONDS {
        return Err("Authentication session expired. Please try again.");
    }
    Ok(entry
        .get("redirect_to")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_owned())
}

/// Django's `LoginCallbackActionView`: the code becomes a person; a known one is signed in, a
/// new one is held in the session until they answer the age question.
pub(crate) async fn callback(Query(query): Query<CallbackQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let now = context.now.as_second();
    let locale = context.locale;
    let index = absolute(&request, "/");
    let mut store = Store::open(&request, now).await?;
    let mut redirect_to = match resolve_state(&mut store, query.state.as_deref(), now) {
        Ok(redirect_to) => redirect_to,
        Err(message) => {
            tracing::warn!(reason = message, "login callback refused");
            inertia::flash("error", locale.t(message))?;
            let cookie = store.save(now).await?;
            return Ok(with_cookie(redirect(index), &cookie));
        }
    };
    let root_domain = context.root_sphere.domain.clone();
    if !redirect_to.is_empty() && !safe_login_redirect(&redirect_to, &root_domain, scheme(&request) == "https") {
        redirect_to.clear();
    }
    if context.viewer.is_some() {
        let cookie = store.save(now).await?;
        let target = if redirect_to.is_empty() { index } else { redirect_to };
        return Ok(with_cookie(redirect(target), &cookie));
    }
    if let Some(error) = query.error.filter(|error| !error.is_empty()) {
        // NOTE: AuthKit reports a failed or cancelled sign-in on the callback.
        tracing::warn!(%error, "AuthKit reported a failed sign-in");
        let cookie = store.save(now).await?;
        let page = format!("/auth-error/?{}", workos::query(&[("error", error.as_str())]));
        return Ok(with_cookie(redirect(page), &cookie));
    }
    let code = query.code.unwrap_or_default();
    let authentication = match WorkOS::from_config().authenticate(&code).await {
        Ok(authentication) => authentication,
        Err(failure) => {
            tracing::warn!(?failure, "WorkOS sign-in failed");
            inertia::flash("error", locale.t("Authentication failed"))?;
            let cookie = store.save(now).await?;
            return Ok(with_cookie(redirect(index), &cookie));
        }
    };
    let claim_token = store.take_str("pending_claim_token");
    if !accounts::has_account(&authentication.identity).await? {
        store.data.insert(
            PENDING.to_owned(),
            json!({
                "authentication": authentication,
                "claim_token": claim_token,
                "redirect_to": redirect_to,
                "confirmation_token": "",
                "started_at": iso(now),
            }),
        );
        let cookie = store.save(now).await?;
        crate::note!("first sign-in held for the age question");
        return Ok(with_cookie(redirect(absolute(&request, SIGNUP_AGE_PATH)), &cookie));
    }
    let finished = finish_login(
        &request,
        &context,
        store,
        &Finish {
            authentication: &authentication,
            redirect_to: &redirect_to,
            age_band: accounts::UNKNOWN,
            claim_token: &claim_token,
        },
    )
    .await?;
    Ok(with_cookie(redirect(finished.destination), &finished.cookie))
}

struct Finish<'a> {
    authentication: &'a Authentication,
    redirect_to: &'a str,
    age_band: &'a str,
    claim_token: &'a str,
}

struct Finished {
    destination: String,
    cookie: String,
}

fn onboarding_url(request: &Request, redirect_to: &str) -> String {
    let parts = split(redirect_to);
    // SAFETY: stripping a trusted origin can leave a network-path reference to another host.
    let next = if crate::http::panel::is_same_site_path(parts.path_and_suffix) {
        parts.path_and_suffix
    } else {
        "/"
    };
    let onboarding = format!("/crowd/profile/?{}", workos::query(&[("next", next)]));
    if parts.netloc.is_empty() {
        absolute(request, &onboarding)
    } else if parts.scheme.is_empty() {
        format!("{}://{}{onboarding}", scheme(request), parts.netloc)
    } else {
        format!("{}://{}{onboarding}", parts.scheme, parts.netloc)
    }
}

/// Django's `_announce_login_outcome`: what a claim link and the provider's address came to.
fn announce(context: &Context, provisioned: &accounts::Provisioned) -> laravel::Result<()> {
    let locale = context.locale;
    match provisioned.claim {
        Some(Claim::Converted) => inertia::flash("success", locale.t("Profile claimed — it is now your own account."))?,
        Some(Claim::AlreadyAuthenticated) => inertia::flash(
            "info",
            locale.t("You already have an account, so this profile can't be moved into it. Ask the person who invited you to enroll you directly."),
        )?,
        Some(Claim::Invalid) | None => {}
    }
    if provisioned.email_conflict {
        inertia::flash(
            "warning",
            locale.t("That email address already belongs to another account, so it was not set. Set a different one in your profile."),
        )?;
    }
    Ok(())
}

/// Django's `_finish_login`: provision, sign in, copy the provider's claims, and send a
/// nameless account to its profile first.
async fn finish_login(
    request: &Request,
    context: &Context,
    mut store: Store,
    finish: &Finish<'_>,
) -> laravel::Result<Finished> {
    let now = context.now.as_second();
    let locale = context.locale;
    let index = absolute(request, "/");
    store.data.remove(PENDING);
    let identity = &finish.authentication.identity;
    let new = NewAccount {
        identity,
        age_band: finish.age_band,
        active: true,
    };
    let provisioned = accounts::provision(&new, finish.claim_token, now).await?;
    announce(context, &provisioned)?;
    let account = provisioned.account;
    if !account.is_active {
        inertia::flash("error", locale.t("This account is inactive. Contact support for help."))?;
        let cookie = store.save(now).await?;
        return Ok(Finished {
            destination: index,
            cookie,
        });
    }
    let mut data = store.data;
    data.insert(SESSION_ID.to_owned(), json!(finish.authentication.session_id));
    let key = django_session::login(
        store.key.as_deref(),
        data,
        &LoginUser {
            id: account.id,
            password: &account.password,
        },
        &secret(),
        now,
    )
    .await?;
    let cookie = django_session::cookie(&key, now);
    let anonymous = request.session()?;
    if anonymous.get::<bool>("anonymous_enrollment_active").unwrap_or(false) {
        for name in [
            "anonymous_user_code",
            "anonymous_enrollment_active",
            "anonymous_event_id",
        ] {
            anonymous.forget(name);
        }
    }
    accounts::sync_identity(&account, identity, now).await?;
    crate::note!(user_id = account.id, "signed in through WorkOS");
    if accounts::name(account.id).await?.trim().is_empty() {
        inertia::flash("success", locale.t("Please complete your profile."))?;
        let destination = onboarding_url(request, finish.redirect_to);
        return Ok(Finished { destination, cookie });
    }
    let destination = if finish.redirect_to.is_empty() {
        index
    } else {
        finish.redirect_to.to_owned()
    };
    Ok(Finished { destination, cookie })
}

/// Django's `_PendingSignup`.
#[derive(Debug, Clone, Deserialize)]
struct Pending {
    authentication: Authentication,
    #[serde(default)]
    claim_token: String,
    #[serde(default)]
    redirect_to: String,
    #[serde(default)]
    confirmation_token: String,
    started_at: String,
}

/// Django's `_read_pending_signup`: a first sign-in waiting for its age answer, for under an
/// hour; a lapsed one is dropped with a message.
async fn read_pending(context: &Context, store: &mut Store) -> laravel::Result<Option<Pending>> {
    if context.viewer.is_some() {
        return Ok(None);
    }
    let Some(pending) = store
        .data
        .get(PENDING)
        .cloned()
        .and_then(|value| serde_json::from_value::<Pending>(value).ok())
        .filter(|pending| !pending.authentication.identity.provider_user_id.is_empty())
    else {
        return Ok(None);
    };
    let started = parse_stored(&pending.started_at).map_or(i64::MIN, laravel::time::Timestamp::as_second);
    if context.now.as_second().saturating_sub(started) > PENDING_MAX_AGE_SECONDS {
        store.data.remove(PENDING);
        store.save(context.now.as_second()).await?;
        inertia::flash("info", context.locale.t("Your sign-in timed out. Sign in again."))?;
        crate::note!("pending signup timed out");
        return Ok(None);
    }
    Ok(Some(pending))
}

/// The signup form's errors, by field.
#[derive(Debug, Default, Serialize, TS)]
#[ts(export)]
pub(crate) struct SignupErrors {
    name: Option<String>,
    age_band: Option<String>,
}

async fn age_page(
    context: &Context,
    name: &str,
    token: &str,
    chosen: Option<AgeAnswer>,
    errors: SignupErrors,
) -> laravel::Result<Response> {
    set_title(context, &context.locale.t("Create your account"), true);
    let shell = shell(context).await?;
    Ok(inertia::render("Auth/SignupAge", props! { shell, name, token, chosen, errors }).into_response())
}

/// Django's `SignupAgePageView.get`: a fresh single-use confirmation token per showing, and the
/// provider's name as a soft default, never a raw email address.
pub(crate) async fn signup_age(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let now = context.now.as_second();
    let mut store = Store::open(&request, now).await?;
    let Some(pending) = read_pending(&context, &mut store).await? else {
        return Ok(redirect("/".to_owned()));
    };
    let nonce = laravel::str::random(22);
    let token = django_session::dumps(
        &json!({ "nonce": nonce }).to_string(),
        AGE_CONFIRMATION_SALT,
        &secret(),
        now,
    );
    if let Some(entry) = store.data.get_mut(PENDING).and_then(serde_json::Value::as_object_mut) {
        entry.insert("confirmation_token".to_owned(), token.clone().into());
    }
    let cookie = store.save(now).await?;
    let name = pending.authentication.identity.display_name();
    let page = age_page(&context, &name, &token, None, SignupErrors::default()).await?;
    Ok(with_cookie(page, &cookie))
}

/// Django's `_valid_signup_confirmation`: signed by us, under ten minutes old, and the one
/// this browser was last shown.
fn valid_confirmation(token: &str, expected: &str, now: i64) -> bool {
    !expected.is_empty()
        && django_session::loads(token, AGE_CONFIRMATION_SALT, &secret(), now, STATE_MAX_AGE_SECONDS).is_some()
        && token == expected
}

/// Django's `SignupAgeForm`: an age range is required; a display name too, and not an email
/// address, unless the answer is under 13, which collects no name.
fn clean_signup(context: &Context, band: &str, raw_name: &str) -> (Option<AgeAnswer>, String, SignupErrors) {
    let locale = context.locale;
    let answer = AgeAnswer::parse(band);
    let mut errors = SignupErrors::default();
    let length = raw_name.chars().count();
    let name = raw_name.trim().to_owned();
    if length > NAME_MAX_LENGTH {
        errors.name = Some(too_long(context.locale, NAME_MAX_LENGTH, length));
    }
    match answer {
        None => errors.age_band = Some(locale.t("This field is required.")),
        Some(AgeAnswer::UnderThirteen) => return (answer, String::new(), errors),
        Some(_) if errors.name.is_some() => {}
        Some(_) if name.is_empty() => errors.name = Some(locale.t("Enter a display name.")),
        Some(_) if looks_like_email(&name) => {
            errors.name = Some(locale.t("Enter a display name, not an email address."));
        }
        Some(_) => {}
    }
    (answer, name, errors)
}

/// Django's `SignupAgePageView.post`: under 13 leaves a disabled account and signs out to
/// the guardian page; any other answer with a display name creates the account and signs in.
pub(crate) async fn submit_signup_age(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let now = context.now.as_second();
    let locale = context.locale;
    let mut store = Store::open(&request, now).await?;
    let Some(pending) = read_pending(&context, &mut store).await? else {
        return Ok(redirect("/".to_owned()));
    };
    let input = fields(&request)?;
    let field = |name: &str| input.get(name).map_or_default(String::as_str);
    if !valid_confirmation(field("confirmation_token"), &pending.confirmation_token, now) {
        crate::note!("signup age confirmation expired");
        inertia::flash(
            "error",
            locale.t("This age confirmation has expired. Choose your age range again."),
        )?;
        return Ok(redirect(SIGNUP_AGE_PATH.to_owned()));
    }
    let (answer, name, errors) = clean_signup(&context, field("age_band"), field("name"));
    let Some(answer) = answer.filter(|_| errors.age_band.is_none() && errors.name.is_none()) else {
        return age_page(&context, field("name"), field("confirmation_token"), answer, errors).await;
    };
    if answer == AgeAnswer::UnderThirteen {
        accounts::reject(&pending.authentication.identity, now).await?;
        crate::note!("independent signup declined: below minimum age");
        return guardian_page(&request, &context, store, &pending.authentication.session_id).await;
    }
    crate::note!("signup age range confirmed");
    // NOTE: Django pins the chosen name onto the identity, so the account is created with it
    // rather than with the provider's name claim.
    let mut authentication = pending.authentication.clone();
    authentication.identity.name = name;
    let finished = finish_login(
        &request,
        &context,
        store,
        &Finish {
            authentication: &authentication,
            redirect_to: &pending.redirect_to,
            age_band: answer.as_str(),
            claim_token: &pending.claim_token,
        },
    )
    .await?;
    // NOTE: Django renders a page that moves on to another sphere's host, since CSP
    // `form-action` stops a form POST from redirecting there; an Inertia visit gets the same
    // full-page move from `location`.
    let other_host = split(&finished.destination).netloc;
    let response = if !other_host.is_empty() && other_host != host(&request) {
        inertia::location(&finished.destination)?.into_response()
    } else {
        redirect(finished.destination.clone())
    };
    Ok(with_cookie(response, &finished.cookie))
}

/// Django's `sign_out_to_guardian_page`: the session goes (pending signup and claim token
/// with it) and the page points to the guardian-managed route.
async fn guardian_page(
    request: &Request,
    context: &Context,
    store: Store,
    session_id: &str,
) -> laravel::Result<Response> {
    if let Some(key) = &store.key {
        django_session::flush(key).await?;
    }
    set_title(context, &context.locale.t("Join with a parent or guardian"), true);
    let shell = shell(context).await?;
    let login_url = format!("{}://{}{LOGIN_PATH}", scheme(request), context.root_sphere.domain);
    // SAFETY: ending the `AuthKit` session first keeps the next sign-in from silently resuming
    // the account that was just refused.
    let guardian_url = if session_id.is_empty() {
        login_url
    } else {
        WorkOS::from_config().logout_url(session_id, &login_url)
    };
    let page = inertia::render(
        "Auth/SignupGuardian",
        props! { shell, guardianUrl => guardian_url, minAge => MIN_ACCOUNT_AGE },
    )
    .into_response();
    Ok(with_cookie(page, &django_session::cleared_cookie()))
}

/// Django's `sign_out_to_guardian_page` for a signed-in account that has just declared itself
/// under 13 (`ProfileAgeRangePageView.post`): its `AuthKit` session ends with the page's link.
pub(crate) async fn sign_out_to_guardian_page(request: &Request, context: &Context) -> laravel::Result<Response> {
    let store = Store::open(request, context.now.as_second()).await?;
    let session_id = store
        .data
        .get(SESSION_ID)
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_owned();
    guardian_page(request, context, store, &session_id).await
}

/// The `logout_target` cookie's `Set-Cookie` line: Django's `set_cookie(…, httponly=True,
/// samesite="Lax")` on the session cookie's domain, or its `delete_cookie` with no value.
fn logout_target_cookie(request: &Request, value: &str, now: i64) -> String {
    crate::django_cookie::header(
        LOGOUT_TARGET,
        value,
        &crate::django_cookie::Attributes {
            domain: crate::django_cookie::session_domain(),
            max_age: Some(if value.is_empty() {
                0
            } else {
                LOGOUT_TARGET_MAX_AGE_SECONDS
            }),
            now: if value.is_empty() { 0 } else { now },
            http_only: !value.is_empty(),
            secure: !value.is_empty() && scheme(request) == "https",
        },
    )
}

/// Django's `LogoutActionView`: the session goes, then `AuthKit`'s sign-out, which returns to our
/// logout redirect; the sphere the person left from rides in a signed cookie. A sign-in from
/// before `WorkOS` has no `AuthKit` session to end, so it goes straight back.
pub(crate) async fn logout(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let now = context.now.as_second();
    let store = Store::open(&request, now).await?;
    let session_id = store
        .data
        .get(SESSION_ID)
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_owned();
    if let Some(key) = &store.key {
        django_session::flush(key).await?;
    }
    if let Some(viewer) = &context.viewer {
        crate::note!(user_id = viewer.id, "signed out");
    }
    let last_domain = context.sphere.domain.clone();
    let cleared = django_session::cleared_cookie();
    if session_id.is_empty() {
        let home = format!("{}://{last_domain}/", scheme(&request));
        return Ok(with_cookie(redirect(home), &cleared));
    }
    let return_to = format!(
        "{}://{}{LOGOUT_REDIRECT_PATH}",
        scheme(&request),
        context.root_sphere.domain
    );
    let target = django_session::dumps(
        &json!({ "last_domain": last_domain }).to_string(),
        LOGOUT_TARGET,
        &secret(),
        now,
    );
    let response = with_cookie(
        redirect(WorkOS::from_config().logout_url(&session_id, &return_to)),
        &cleared,
    );
    Ok(with_cookie(response, &logout_target_cookie(&request, &target, now)))
}

/// Django's `_logout_domain`: the sphere the signed `logout_target` cookie names, if it is ours
/// and fresh.
fn logout_domain(request: &Request, now: i64) -> String {
    django_session::cookie_value(request, LOGOUT_TARGET)
        .and_then(|token| django_session::loads(&token, LOGOUT_TARGET, &secret(), now, LOGOUT_TARGET_MAX_AGE_SECONDS))
        .and_then(|target| target.get("last_domain")?.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// Django's `LogoutRedirectActionView`: where `AuthKit` returns after sign-out, back to the
/// sphere left from when it is one this app serves; anything else ends on the home page with a
/// warning.
pub(crate) async fn logout_redirect(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let locale = context.locale;
    let mut destination = "/".to_owned();
    let last_domain = logout_domain(&request, context.now.as_second());
    if !last_domain.is_empty() {
        if may_land_on(&last_domain).await? {
            destination = format!("{}://{last_domain}/", scheme(&request));
        } else {
            inertia::flash("warning", locale.t("Invalid domain for redirect."))?;
        }
    }
    let response = redirect(destination);
    Ok(with_cookie(response, &logout_target_cookie(&request, "", 0)))
}

/// Django's `_may_land_on`: a bare hostname (so `evil.com#x.ROOT_DOMAIN` cannot pass the
/// suffix match), on the root domain or a sphere's own domain.
async fn may_land_on(domain: &str) -> laravel::Result<bool> {
    if !bare_hostname(domain) {
        return Ok(false);
    }
    let root_domain = crate::deployment::settings().root_domain;
    if !root_domain.is_empty() && (domain == root_domain || domain.ends_with(&format!(".{root_domain}"))) {
        return Ok(true);
    }
    sphere_domain_exists(domain).await
}

/// Django's `is_known_sphere_domain`.
async fn sphere_domain_exists(domain: &str) -> laravel::Result<bool> {
    let found = laravel::db::query!(
        "SELECT COUNT(*) FROM sphere JOIN django_site ON django_site.id = sphere.site_id WHERE django_site.domain = {domain}"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    Ok(found > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_redirects_stay_on_the_root_domain_and_its_subdomains() {
        let root = "zagrajmy.net";
        assert!(safe_login_redirect("/event/x/", root, false), "a path");
        assert!(
            safe_login_redirect("https://kapitularz.zagrajmy.net/", root, false),
            "a subdomain"
        );
        assert!(!safe_login_redirect("https://evil.com/", root, false), "another host");
        assert!(
            !safe_login_redirect("//evil.com/", root, false),
            "a scheme-relative host"
        );
        assert!(!safe_login_redirect("/\\evil.com", root, false), "a backslash host");
        assert!(
            !safe_login_redirect("https://evil.com#x.zagrajmy.net", root, false),
            "a fragment trick"
        );
        assert!(!safe_login_redirect("javascript:alert(1)", root, false), "a script URL");
        assert!(
            !safe_login_redirect("http://zagrajmy.net/", root, true),
            "plain HTTP when HTTPS is required"
        );
    }

    #[test]
    fn a_bare_hostname_has_only_dns_labels() {
        assert!(bare_hostname("kapitularz.zagrajmy.net"), "labels");
        assert!(!bare_hostname("evil.com#x.zagrajmy.net"), "a fragment");
        assert!(!bare_hostname("-bad.net"), "a leading dash");
    }
}
