//! Django's `gates/web/django/user/auth.py`: sign-in through Auth0, the age question a first
//! sign-in stops at, and sign-out. Every step reads and writes Django's own `django_session`
//! row and `sessionid` cookie, so a browser can move between this app and Django mid-sign-in.
//!
//! Django keeps the OAuth state twice (Authlib's `_state_auth0_<state>` session key and an
//! `oauth_state:<state>` cache entry with the return address); here the session key carries
//! both, so the state is single-use and bound to the browser that started the sign-in.

use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::json;
use ts_rs::TS;

use crate::accounts::{self, Claim, NewAccount};
use crate::auth0::{self, Auth0, UserInfo, looks_like_email};
use crate::django_session::{self, Django, LoginUser, SessionData};
use crate::http::context::{Context, parse_stored, stored};
use crate::http::forms::too_long;
use crate::http::handlers::crowd::fields;
use crate::http::handlers::crowd_privacy::AgeAnswer;
use crate::http::shell::{set_title, shell};
use crate::percent;

const LOGIN_PATH: &str = "/crowd/auth0/do/login";
const CALLBACK_PATH: &str = "/crowd/auth0/do/login/callback";
const SIGNUP_AGE_PATH: &str = "/crowd/auth0/signup/age";
const LOGOUT_REDIRECT_PATH: &str = "/crowd/auth0/do/logout/redirect";
/// Django's `PENDING_SIGNUP_SESSION_KEY`.
const PENDING: &str = "pending_signup";
/// Django's `PENDING_SIGNUP_MAX_AGE`: an abandoned signup is not finished by the next person
/// at this browser.
const PENDING_MAX_AGE_SECONDS: i64 = 3600;
/// Django's `CACHE_TIMEOUT`, which bounds both the OAuth state and the age confirmation.
const STATE_MAX_AGE_SECONDS: i64 = 600;
/// Authlib's state expiry inside the session.
const AUTHLIB_STATE_SECONDS: i64 = 3600;
const AGE_CONFIRMATION_SALT: &str = "crowd.age-confirmation";
/// Django's `MIN_ACCOUNT_AGE`.
const MIN_ACCOUNT_AGE: u8 = 13;
const NAME_MAX_LENGTH: usize = 255;

/// Where a visitor signs in and comes back from to `next`.
pub(crate) fn login_url(next: &str) -> String {
    format!("{LOGIN_PATH}?next={}", percent::path(next))
}

fn state_key(state: &str) -> String {
    format!("_state_auth0_{state}")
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
    let login = format!("/crowd/auth0/do/login?next={}", percent::component(next));
    Ok(with_cookie(redirect(login), &cookie))
}

/// Django's `Auth0LoginActionView`: a sign-in starts on the root domain, where the state is
/// kept, and goes on to Auth0.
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
            format!("{login_url}?{}", auth0::query(&pairs))
        };
        return Ok(redirect(url));
    }
    let state = laravel::str::random(43);
    // Authlib's `generate_token(20)`: the ID token must carry it back.
    let nonce = laravel::str::random(20);
    let callback = absolute(&request, CALLBACK_PATH);
    let mut store = Store::open(&request, now).await?;
    store.data.insert(
        state_key(&state),
        json!({
            "data": {"redirect_uri": callback, "redirect_to": next, "nonce": nonce, "created_at": iso(now)},
            "exp": now.saturating_add(AUTHLIB_STATE_SECONDS),
        }),
    );
    let cookie = store.save(now).await?;
    crate::note!(signup, "sign-in sent to Auth0");
    let url = Auth0::from_config().authorize_url(&callback, &state, &nonce, signup);
    Ok(with_cookie(redirect(url), &cookie))
}

#[laravel::query]
pub(crate) struct CallbackQuery {
    state: Option<String>,
    code: Option<String>,
}

/// What a sign-in started with, read back from its state.
struct Started {
    callback: String,
    redirect_to: String,
    nonce: String,
}

/// Django's `_resolve_oauth_state` plus Authlib's state check: the state must be one this
/// browser started, unused and under ten minutes old. It is spent either way.
fn resolve_state(store: &mut Store, state: Option<&str>, now: i64) -> Result<Started, &'static str> {
    let Some(state) = state.filter(|state| !state.is_empty()) else {
        return Err("Invalid authentication request: missing state parameter");
    };
    let Some(entry) = store.data.remove(&state_key(state)) else {
        return Err("Authentication session expired. Please try again.");
    };
    let data = entry.get("data").ok_or("Invalid authentication state")?;
    let created = data
        .get("created_at")
        .and_then(serde_json::Value::as_str)
        .and_then(parse_stored)
        .ok_or("Invalid authentication state")?;
    if now.saturating_sub(created.as_second()) > STATE_MAX_AGE_SECONDS {
        return Err("Authentication session expired. Please try again.");
    }
    Ok(Started {
        callback: data
            .get("redirect_uri")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        redirect_to: data
            .get("redirect_to")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        nonce: data
            .get("nonce")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned(),
    })
}

/// Django's `Auth0LoginCallbackActionView`: the code becomes a person; a known one is signed
/// in, a new one is held in the session until they answer the age question.
pub(crate) async fn callback(Query(query): Query<CallbackQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let now = context.now.as_second();
    let locale = context.locale;
    let index = absolute(&request, "/");
    let mut store = Store::open(&request, now).await?;
    let started = match resolve_state(&mut store, query.state.as_deref(), now) {
        Ok(started) => started,
        Err(message) => {
            tracing::warn!(reason = message, "Auth0 callback refused");
            inertia::flash("error", locale.t(message))?;
            let cookie = store.save(now).await?;
            return Ok(with_cookie(redirect(index), &cookie));
        }
    };
    let root_domain = context.root_sphere.domain.clone();
    let mut redirect_to = started.redirect_to;
    if !redirect_to.is_empty() && !safe_login_redirect(&redirect_to, &root_domain, scheme(&request) == "https") {
        redirect_to.clear();
    }
    if context.viewer.is_some() {
        let cookie = store.save(now).await?;
        let target = if redirect_to.is_empty() { index } else { redirect_to };
        return Ok(with_cookie(redirect(target), &cookie));
    }
    let code = query.code.unwrap_or_default();
    let info = match Auth0::from_config()
        .exchange(&code, &started.callback, &started.nonce)
        .await
    {
        Ok(info) => info,
        Err(failure) => {
            tracing::warn!(?failure, "Auth0 sign-in failed");
            inertia::flash("error", locale.t("Authentication failed"))?;
            let cookie = store.save(now).await?;
            return Ok(with_cookie(redirect(index), &cookie));
        }
    };
    let claim_token = store.take_str("pending_claim_token");
    if !accounts::has_account(&info.username()).await? {
        store.data.insert(
            PENDING.to_owned(),
            json!({
                "userinfo": info,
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
            info: &info,
            redirect_to: &redirect_to,
            age_band: accounts::UNKNOWN,
            claim_token: &claim_token,
        },
    )
    .await?;
    Ok(with_cookie(redirect(finished.destination), &finished.cookie))
}

struct Finish<'a> {
    info: &'a UserInfo,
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
    let onboarding = format!("/crowd/profile/?{}", auth0::query(&[("next", next)]));
    if parts.netloc.is_empty() {
        absolute(request, &onboarding)
    } else if parts.scheme.is_empty() {
        format!("{}://{}{onboarding}", scheme(request), parts.netloc)
    } else {
        format!("{}://{}{onboarding}", parts.scheme, parts.netloc)
    }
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
    let new = NewAccount {
        info: finish.info,
        age_band: finish.age_band,
        active: true,
    };
    let provisioned = accounts::provision(&new, finish.claim_token, now).await?;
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
    let account = provisioned.account;
    if !account.is_active {
        inertia::flash("error", locale.t("This account is inactive. Contact support for help."))?;
        let cookie = store.save(now).await?;
        return Ok(Finished {
            destination: index,
            cookie,
        });
    }
    let key = django_session::login(
        store.key.as_deref(),
        store.data,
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
    accounts::sync_identity(&account, finish.info, now).await?;
    crate::note!(user_id = account.id, "signed in through Auth0");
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
    userinfo: UserInfo,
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
        .and_then(|pending| {
            pending
                .userinfo
                .clone()
                .validated()
                .map(|userinfo| Pending { userinfo, ..pending })
        })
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

/// Django's `Auth0SignupAgePageView.get`: a fresh single-use confirmation token per showing.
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
    let name = pending.userinfo.display_name().unwrap_or_default();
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

/// Django's `Auth0SignupAgePageView.post`: under 13 leaves a disabled account and signs out to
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
        accounts::reject(&pending.userinfo, now).await?;
        return guardian_page(&request, &context, store).await;
    }
    crate::note!("signup age range confirmed");
    // NOTE: Django pins the chosen name onto the claim and clears the other name claims, so a
    // later email-shaped `name` from Auth0 cannot win through `display_name`.
    let info = UserInfo {
        name,
        nickname: String::new(),
        preferred_username: String::new(),
        given_name: String::new(),
        family_name: String::new(),
        ..pending.userinfo.clone()
    };
    let finished = finish_login(
        &request,
        &context,
        store,
        &Finish {
            info: &info,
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

/// Django's `_auth0_logout_url`: Auth0 forgets the sign-in, then our logout redirect sends the
/// browser on to `redirect_to` on `last_domain`.
fn logout_url(request: &Request, context: &Context, last_domain: Option<&str>, redirect_to: &str) -> String {
    let root_domain = &context.root_sphere.domain;
    let last_domain = last_domain.unwrap_or(root_domain);
    let return_to = format!(
        "{}://{root_domain}{LOGOUT_REDIRECT_PATH}?last_domain={last_domain}&redirect_to={redirect_to}",
        scheme(request)
    );
    Auth0::from_config().logout_url(&return_to)
}

/// Django's `sign_out_to_guardian_page`: the session goes (pending signup and claim token
/// with it) and the page points to the guardian-managed route.
async fn guardian_page(request: &Request, context: &Context, store: Store) -> laravel::Result<Response> {
    if let Some(key) = &store.key {
        django_session::flush(key).await?;
    }
    crate::note!("independent signup declined: below minimum age");
    set_title(context, &context.locale.t("Join with a parent or guardian"), true);
    let shell = shell(context).await?;
    let guardian_url = logout_url(request, context, None, LOGIN_PATH);
    let page = inertia::render(
        "Auth/SignupGuardian",
        props! { shell, guardianUrl => guardian_url, minAge => MIN_ACCOUNT_AGE },
    )
    .into_response();
    Ok(with_cookie(page, &django_session::cleared_cookie()))
}

/// Django's `Auth0LogoutActionView`: the session goes, then Auth0's logout, which returns to
/// the sphere the person left from.
pub(crate) async fn logout(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(key) = django_session::session_key(&request) {
        django_session::flush(&key).await?;
    }
    if let Some(viewer) = &context.viewer {
        crate::note!(user_id = viewer.id, "signed out");
    }
    let url = logout_url(&request, &context, Some(&context.sphere.domain), "/");
    Ok(with_cookie(redirect(url), &django_session::cleared_cookie()))
}

#[laravel::query]
pub(crate) struct LogoutRedirectQuery {
    redirect_to: Option<String>,
    last_domain: Option<String>,
}

/// Django's `Auth0LogoutRedirectActionView`: back to a same-host path on a domain this app
/// serves; anything else ends on the home page with a warning.
pub(crate) async fn logout_redirect(
    Query(query): Query<LogoutRedirectQuery>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let locale = context.locale;
    let mut target = "/".to_owned();
    if let Some(redirect_to) = query.redirect_to.filter(|value| !value.is_empty()) {
        if url_allowed(&redirect_to, &[], scheme(&request) == "https") {
            target = redirect_to;
        } else {
            inertia::flash("warning", locale.t("Invalid redirect URL."))?;
        }
    }
    let Some(last_domain) = query.last_domain.filter(|value| !value.is_empty()) else {
        return Ok(redirect(target));
    };
    let root_domain = crate::deployment::settings().root_domain;
    let known = bare_hostname(&last_domain);
    if !known {
        inertia::flash("warning", locale.t("Invalid domain for redirect."))?;
        return Ok(redirect(target));
    }
    let ours =
        !root_domain.is_empty() && (last_domain == root_domain || last_domain.ends_with(&format!(".{root_domain}")));
    if ours || sphere_domain_exists(&last_domain).await? {
        return Ok(redirect(format!("{}://{last_domain}{target}", scheme(&request))));
    }
    inertia::flash("warning", locale.t("Invalid domain for redirect."))?;
    Ok(redirect(target))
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
