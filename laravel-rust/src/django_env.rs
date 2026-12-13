//! Django's production environment, read under Django's own names (`edges/settings.py`), so the
//! env file Django's compose stack runs with runs this server too.
//!
//! [`derived`] turns Django's variables into the framework's (`SECRET_KEY` into `APP_KEY` and
//! `DJANGO_SECRET_KEY`, `USE_POSTGRES` and `DB_*` into `DATABASE_URL`, `EMAIL_URL` into the
//! mailer), never over a framework variable that is already set. [`check`] refuses to start on a
//! setting this server cannot honour, naming the variable and never its value; [`notices`]
//! names the settings that have no job here, so none is ignored without a word.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use hmac::{KeyInit, Mac};
use laravel::config::Env;
use sha2::{Digest, Sha256};

/// Django's `environ` booleans.
fn truthy(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "true" | "on" | "ok" | "y" | "yes" | "1"
    )
}

fn get(env: &Env, key: &str) -> Option<String> {
    env.get::<String>(key).filter(|value| !value.trim().is_empty())
}

/// What a Django `ENV` is called by the framework. Staging runs `ENV=production`, as Django does.
fn app_env(env: &str) -> &'static str {
    if env == "development" { "local" } else { "production" }
}

/// `SECRET_KEY` keyed into a 32-byte AES key: the framework encrypts its own cookies with
/// `APP_KEY`, which Django's env file does not have. Every instance derives the same key.
fn app_key(secret_key: &str) -> Option<String> {
    let mut mac = hmac::Hmac::<Sha256>::new_from_slice(secret_key.as_bytes()).ok()?;
    mac.update(b"zagrajmy-rust APP_KEY");
    Some(format!("base64:{}", STANDARD.encode(mac.finalize().into_bytes())))
}

/// `quote(value, safe="")`, as Django builds the DBOS URL from the same variables.
fn quoted(value: &str) -> String {
    value.bytes().fold(String::new(), |mut quoted, byte| {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            quoted.push(char::from(byte));
        } else {
            quoted.push('%');
            quoted.extend(
                [byte >> 4, byte & 0x0f]
                    .into_iter()
                    .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
                    .map(|digit| digit.to_ascii_uppercase()),
            );
        }
        quoted
    })
}

const POSTGRES_PARTS: [&str; 4] = ["DB_USER", "DB_HOST", "DB_NAME", "DB_PASSWORD"];

/// Django's `DATABASES`: Postgres from `DB_*` when `USE_POSTGRES`, else the SQLite file `DB_NAME`.
fn database(env: &Env) -> Vec<(&'static str, String)> {
    if get(env, "USE_POSTGRES").is_some_and(|value| truthy(&value)) {
        let var = |key: &str| get(env, key).unwrap_or_default();
        let port = get(env, "DB_PORT").map_or_else(String::new, |port| format!(":{port}"));
        let url = format!(
            "postgres://{}:{}@{}{port}/{}",
            quoted(&var("DB_USER")),
            quoted(&var("DB_PASSWORD")),
            var("DB_HOST"),
            quoted(&var("DB_NAME")),
        );
        return vec![("DB_CONNECTION", "pgsql".to_owned()), ("DATABASE_URL", url)];
    }
    get(env, "DB_NAME").map_or_else(Vec::new, |name| {
        vec![
            ("DB_CONNECTION", "sqlite".to_owned()),
            ("DATABASE_URL", format!("sqlite://{name}?mode=rwc")),
        ]
    })
}

/// The transports `EMAIL_URL` may name here: django-environ's console and file backends.
enum Mailer {
    Log,
    File(String),
    Unsupported,
}

fn mailer(url: &str) -> Mailer {
    let (scheme, rest) = url.split_once("://").unwrap_or((url, ""));
    match scheme {
        "consolemail" | "dummymail" => Mailer::Log,
        "filemail" => Mailer::File(rest.split(['?', '#']).next().unwrap_or_default().to_owned()),
        _ => Mailer::Unsupported,
    }
}

/// `"Zagrajmy <noreply@zagrajmy.net>"` as a name and an address.
fn sender(from: &str) -> (Option<String>, String) {
    match from.rsplit_once('<') {
        Some((name, address)) => {
            let name = name.trim().trim_matches('"').trim();
            (
                (!name.is_empty()).then(|| name.to_owned()),
                address.trim_end_matches('>').trim().to_owned(),
            )
        }
        None => (None, from.trim().to_owned()),
    }
}

/// The framework's variables Django's env file implies, for each one not already set.
#[must_use]
pub fn derived(env: &Env) -> Vec<(String, String)> {
    let django_env = get(env, "ENV").unwrap_or_default();
    let production = django_env == "production";
    let mut vars: Vec<(&'static str, String)> = vec![("APP_NAME", "Zagrajmy".to_owned())];
    if let Some(secret) = get(env, "SECRET_KEY") {
        vars.extend(app_key(&secret).map(|key| ("APP_KEY", key)));
        vars.push(("DJANGO_SECRET_KEY", secret));
    }
    if !django_env.is_empty() {
        vars.push(("APP_ENV", app_env(&django_env).to_owned()));
    }
    if let Some(debug) = get(env, "DEBUG") {
        vars.push(("APP_DEBUG", truthy(&debug).to_string()));
    }
    if let Some(root) = get(env, "ROOT_DOMAIN") {
        let scheme = if production { "https" } else { "http" };
        vars.push(("APP_URL", format!("{scheme}://{root}")));
    }
    vars.extend(database(env));
    match get(env, "EMAIL_URL").as_deref().map(mailer) {
        Some(Mailer::Log) => vars.push(("MAIL_MAILER", "log".to_owned())),
        Some(Mailer::File(directory)) => {
            vars.push(("MAIL_MAILER", "file".to_owned()));
            vars.push(("MAIL_FILE_DIR", directory));
        }
        Some(Mailer::Unsupported) | None => {}
    }
    let (name, address) = sender(&get(env, "DEFAULT_FROM_EMAIL").unwrap_or_else(|| DEFAULT_FROM_EMAIL.to_owned()));
    vars.push(("MAIL_FROM_ADDRESS", address));
    vars.extend(name.map(|name| ("MAIL_FROM_NAME", name)));
    // NOTE: the framework's own session holds the CSRF token, as Django's `csrftoken` cookie does:
    // Django keeps that cookie a year (`CSRF_COOKIE_AGE`) and Secure in production.
    vars.push(("SESSION_LIFETIME", CSRF_COOKIE_AGE_MINUTES.to_string()));
    vars.push(("SESSION_SECURE_COOKIE", production.to_string()));
    if production {
        vars.push(("LOG_FORMAT", "json".to_owned()));
    }
    vars.into_iter()
        .filter(|(key, _)| get(env, key).is_none())
        .map(|(key, value)| (key.to_owned(), value))
        .collect()
}

const DEFAULT_FROM_EMAIL: &str = "Zagrajmy <noreply@zagrajmy.net>";
/// Django's `CSRF_COOKIE_AGE`, 52 weeks.
const CSRF_COOKIE_AGE_MINUTES: u32 = 60 * 24 * 7 * 52;

/// `workers/parley/dev-signing-key.pem`'s public key, as Django's settings fingerprint it.
const PARLEY_DEV_KEY_FINGERPRINT: &str = "ea6891a6b117bb28a671edec882ab38b8a26a404ad2a8832fb247bcb7f35ab4e";
const PARLEY_DEV_MENTIONS_SECRET: &str = "parley-dev-mentions-secret-not-for-production";

/// Settings this server has no feature for yet: set, they would be ignored, so it does not start.
const NOT_PORTED: [(&str, &str); 3] = [
    (
        "ENCOUNTER_REPLY_EMAIL",
        "calendar replies to encounter invites are not ported (RELEASE.md row 2)",
    ),
    (
        "ENCOUNTER_REPLY_WEBHOOK_SECRET",
        "the calendar-reply hook /hooks/calendar-replies is not ported (RELEASE.md row 2)",
    ),
    (
        "STRIPE_BILLING_WEBHOOK_SECRET",
        "the yearly plan's billing webhook is not ported",
    ),
];

/// Django's settings for a person's laptop or the test suite, and Django's own machinery: read by
/// nothing here.
const UNUSED: [(&str, &str); 9] = [
    ("DJANGO_SETTINGS_MODULE", "names Django's settings module"),
    ("STATIC_ROOT", "static files are built into the image"),
    (
        "CREDENTIALS_ENCRYPTION_KEY",
        "no ported feature reads a sphere connection's token",
    ),
    (
        "DBOS_SYSTEM_DATABASE_URL",
        "jobs run from `rust_job` in the app database",
    ),
    ("VITE_PORT", "Django's Vite dev server only"),
    ("IN_TESTS", "Django's test suite only"),
    ("ZEAL_RAISE", "Django's N+1 checker only"),
    ("DEBUG_TOOLBAR", "Django's debug toolbar only"),
    ("PYTHONPATH", "Python only"),
];

/// Why this server will not start with `env`: one line per variable, naming it, never its value.
///
/// # Errors
///
/// Every problem found, so one restart fixes them all.
pub fn check(env: &Env) -> Result<(), Vec<String>> {
    let mut problems = Vec::new();
    let django_env = get(env, "ENV").unwrap_or_default();
    let deployed = !matches!(django_env.as_str(), "" | "development" | "test");
    for (key, why) in NOT_PORTED {
        if get(env, key).is_some() {
            problems.push(format!("{key} is set, but {why}"));
        }
    }
    if let Some(url) = get(env, "EMAIL_URL")
        && matches!(mailer(&url), Mailer::Unsupported)
    {
        let scheme = url.split_once("://").map_or("", |(scheme, _)| scheme);
        problems.push(format!(
            "EMAIL_URL names the `{scheme}` transport; this server sends with consolemail:// and filemail:// only"
        ));
    }
    if let Some(mode) = get(env, "SCHEDULER_MODE")
        && mode != "dbos"
    {
        problems.push(
            "SCHEDULER_MODE must be `dbos`: the server runs its jobs and sweeps itself, with no external cron"
                .to_owned(),
        );
    }
    if let Some(site) = get(env, "SITE_ID")
        && site.trim() != "1"
    {
        problems.push("SITE_ID must be 1: the root site is site 1 in this server's queries".to_owned());
    }
    if get(env, "USE_POSTGRES").is_some_and(|value| truthy(&value)) && get(env, "DATABASE_URL").is_none() {
        problems.extend(
            POSTGRES_PARTS
                .iter()
                .filter(|key| get(env, key).is_none())
                .map(|key| format!("{key} is required with USE_POSTGRES")),
        );
    }
    if let (Some(name), Some(credentials), Some(location)) = (
        get(env, "GS_BUCKET_NAME"),
        get(env, "GS_CREDENTIALS_JSON"),
        get(env, "GS_LOCATION"),
    ) && let Err(problem) = crate::gcs::Bucket::from_settings(&name, &credentials, &location, "")
    {
        problems.push(problem);
    }
    if let Some(url) = get(env, "MEDIA_URL")
        && url != "/media/"
    {
        problems.push("MEDIA_URL must be /media/: this server serves and links media there".to_owned());
    }
    if deployed {
        if get(env, "PARLEY_MENTIONS_SECRET").as_deref() == Some(PARLEY_DEV_MENTIONS_SECRET) {
            problems.push("PARLEY_MENTIONS_SECRET is the committed development secret".to_owned());
        }
        if get(env, "PARLEY_SIGNING_PRIVATE_KEY")
            .is_some_and(|pem| parley_fingerprint(&pem).as_deref() == Some(PARLEY_DEV_KEY_FINGERPRINT))
        {
            problems.push("PARLEY_SIGNING_PRIVATE_KEY is the committed development key".to_owned());
        }
    }
    if django_env == "production"
        && get(env, "SECRET_KEY")
            .or_else(|| get(env, "DJANGO_SECRET_KEY"))
            .is_none()
    {
        problems.push("SECRET_KEY is required".to_owned());
    }
    if problems.is_empty() { Ok(()) } else { Err(problems) }
}

/// The settings `env` sets that have no job on this server, with why.
#[must_use]
pub fn notices(env: &Env) -> Vec<String> {
    let mut notices: Vec<String> = UNUSED
        .iter()
        .filter(|(key, _)| get(env, key).is_some())
        .map(|(key, why)| format!("{key} is set and not read: {why}"))
        .collect();
    if get(env, "ENV").as_deref() == Some("production") && get(env, "MAIL_POSTAL_ADDRESS").is_none() {
        notices.push("MAIL_POSTAL_ADDRESS is not set: opt-in mails go without the sender's postal address".to_owned());
    }
    notices
}

/// Django's fingerprint of a signing key: SHA-256 over its public key's `SubjectPublicKeyInfo`.
fn parley_fingerprint(pem: &str) -> Option<String> {
    let key = crate::parley_push::load_key(pem).ok()?;
    let public = ring::signature::KeyPair::public_key(&key).as_ref().to_vec();
    // AlgorithmIdentifier { rsaEncryption, NULL }, then the PKCS#1 key as a BIT STRING.
    let algorithm: &[u8] = &[
        0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
    ];
    let bit_string = der(0x03, &[&[0x00], public.as_slice()].concat());
    let spki = der(0x30, &[algorithm, bit_string.as_slice()].concat());
    Some(crate::django_session::hex(&Sha256::digest(&spki)))
}

fn der(tag: u8, body: &[u8]) -> Vec<u8> {
    let length = body.len();
    let mut out = vec![tag];
    if let Ok(short) = u8::try_from(length)
        && short < 0x80
    {
        out.push(short);
    } else {
        let bytes: Vec<u8> = length.to_be_bytes().into_iter().skip_while(|byte| *byte == 0).collect();
        out.push(0x80 | u8::try_from(bytes.len()).unwrap_or_default());
        out.extend(bytes);
    }
    out.extend_from_slice(body);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(vars: &[(&str, &str)]) -> Env {
        Env::from_iter(vars.iter().copied())
    }

    fn value<'a>(vars: &'a [(String, String)], key: &str) -> Option<&'a str> {
        vars.iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.as_str())
    }

    #[test]
    fn djangos_production_env_file_names_the_frameworks_settings() {
        let vars = derived(&env(&[
            ("ENV", "production"),
            ("SECRET_KEY", "s3cret"),
            ("DEBUG", "false"),
            ("ROOT_DOMAIN", "zagrajmy.net"),
            ("USE_POSTGRES", "true"),
            ("DB_NAME", "ludamus"),
            ("DB_USER", "ludamus"),
            ("DB_PASSWORD", "p@ss word"),
            ("DB_HOST", "db"),
            ("DB_PORT", "5432"),
            ("EMAIL_URL", "consolemail://"),
        ]));
        assert_eq!(value(&vars, "DJANGO_SECRET_KEY"), Some("s3cret"));
        assert_eq!(value(&vars, "APP_ENV"), Some("production"));
        assert_eq!(value(&vars, "APP_DEBUG"), Some("false"));
        assert_eq!(value(&vars, "APP_URL"), Some("https://zagrajmy.net"));
        assert_eq!(value(&vars, "DB_CONNECTION"), Some("pgsql"));
        assert_eq!(
            value(&vars, "DATABASE_URL"),
            Some("postgres://ludamus:p%40ss%20word@db:5432/ludamus")
        );
        assert_eq!(value(&vars, "MAIL_MAILER"), Some("log"));
        assert_eq!(value(&vars, "MAIL_FROM_ADDRESS"), Some("noreply@zagrajmy.net"));
        assert_eq!(value(&vars, "MAIL_FROM_NAME"), Some("Zagrajmy"));
        assert_eq!(value(&vars, "SESSION_SECURE_COOKIE"), Some("true"));
        assert_eq!(value(&vars, "LOG_FORMAT"), Some("json"));
        let key = value(&vars, "APP_KEY").unwrap_or_default();
        assert_eq!(
            key,
            app_key("s3cret").unwrap_or_default(),
            "every instance derives one key"
        );
        assert_eq!(
            STANDARD
                .decode(key.trim_start_matches("base64:"))
                .map(|bytes| bytes.len())
                .ok(),
            Some(32)
        );
    }

    #[test]
    fn a_framework_variable_already_set_wins() {
        let vars = derived(&env(&[
            ("SECRET_KEY", "s3cret"),
            ("APP_KEY", "base64:kept"),
            ("DB_NAME", "dev.sqlite3"),
            ("DATABASE_URL", "sqlite://other.sqlite3"),
        ]));
        assert_eq!(value(&vars, "APP_KEY"), None);
        assert_eq!(value(&vars, "DATABASE_URL"), None);
        assert_eq!(value(&vars, "DJANGO_SECRET_KEY"), Some("s3cret"));
    }

    #[test]
    fn sqlite_and_a_file_mailer_as_djangos_e2e_server_has_them() {
        let vars = derived(&env(&[
            ("ENV", "test"),
            ("DB_NAME", "dev.e2e.sqlite3"),
            ("EMAIL_URL", "filemail:///tests/e2e/.e2e-mail"),
        ]));
        assert_eq!(value(&vars, "DATABASE_URL"), Some("sqlite://dev.e2e.sqlite3?mode=rwc"));
        assert_eq!(value(&vars, "MAIL_MAILER"), Some("file"));
        assert_eq!(value(&vars, "MAIL_FILE_DIR"), Some("/tests/e2e/.e2e-mail"));
        assert_eq!(value(&vars, "SESSION_SECURE_COOKIE"), Some("false"));
        assert_eq!(value(&vars, "LOG_FORMAT"), None);
    }

    #[test]
    fn a_setting_this_server_cannot_honour_stops_it_by_name_and_never_shows_the_value() {
        let problems = check(&env(&[
            ("ENV", "production"),
            ("SECRET_KEY", "s3cret"),
            ("EMAIL_URL", "smtp+tls://user:hunter2@mail.example:587"),
            ("ENCOUNTER_REPLY_WEBHOOK_SECRET", "hunter3"),
            ("SCHEDULER_MODE", "cron"),
            ("USE_POSTGRES", "1"),
            ("DB_NAME", "ludamus"),
            ("PARLEY_MENTIONS_SECRET", PARLEY_DEV_MENTIONS_SECRET),
        ]))
        .err()
        .unwrap_or_default();
        let text = problems.join("\n");
        for name in [
            "EMAIL_URL",
            "ENCOUNTER_REPLY_WEBHOOK_SECRET",
            "SCHEDULER_MODE",
            "DB_USER",
            "DB_HOST",
            "DB_PASSWORD",
            "PARLEY_MENTIONS_SECRET",
        ] {
            assert!(text.contains(name), "{name} is named: {text}");
        }
        assert!(!text.contains("hunter"), "no value is shown: {text}");
        assert!(
            !text.contains("DB_NAME"),
            "a variable that is set is not reported: {text}"
        );
    }

    #[test]
    fn djangos_development_values_pass_and_unused_ones_are_named() {
        let local = env(&[
            ("ENV", "development"),
            ("SECRET_KEY", "dev"),
            ("PARLEY_MENTIONS_SECRET", PARLEY_DEV_MENTIONS_SECRET),
            ("SCHEDULER_MODE", "dbos"),
            ("SITE_ID", "1"),
            ("MEDIA_URL", "/media/"),
            ("DJANGO_SETTINGS_MODULE", "ludamus.edges.settings"),
        ]);
        assert_eq!(check(&local), Ok(()));
        assert_eq!(
            notices(&local),
            vec!["DJANGO_SETTINGS_MODULE is set and not read: names Django's settings module".to_owned()]
        );
        assert!(
            check(&env(&[("ENV", "production")])).is_err(),
            "production needs SECRET_KEY"
        );
    }

    #[test]
    fn the_committed_parley_key_is_refused_outside_development() {
        let pem = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../workers/parley/dev-signing-key.pem"
        ))
        .unwrap_or_default();
        assert_eq!(parley_fingerprint(&pem).as_deref(), Some(PARLEY_DEV_KEY_FINGERPRINT));
        let deployed = env(&[
            ("ENV", "production"),
            ("SECRET_KEY", "s"),
            ("PARLEY_SIGNING_PRIVATE_KEY", &pem),
        ]);
        assert!(
            check(&deployed)
                .is_err_and(|problems| problems.iter().any(|line| line.contains("PARLEY_SIGNING_PRIVATE_KEY")))
        );
    }
}
