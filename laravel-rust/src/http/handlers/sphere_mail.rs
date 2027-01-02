//! A sphere's announcement mail to its subscribers (Django's `sphere_announcements_tick` and
//! `_SphereSubscriptionMail`) and the signed unsubscribe link it carries (Django's
//! `UnsubscribePageView` and `UnsubscribeActionView` under `/dashboard/unsubscribe/`).
//!
//! The link is Django's own `signing.dumps` under the `ludamus.sphere-unsubscribe` salt, with no
//! expiry: it has to keep working for as long as the mail sits in an inbox.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::Serialize;
use ts_rs::TS;

use crate::bell::{self, Bell};
use crate::django_session::{self, Django};
use crate::http::context::{Context, Locale, stored};
use crate::http::shell::{set_title, shell};
use crate::jobs::{self, Job, Mail};
use crate::percent;
use crate::stamp::Stamp;
use crate::subscriptions;
use crate::write;

/// Django's `SPHERE_UNSUBSCRIBE_SALT`.
const SALT: &str = "ludamus.sphere-unsubscribe";

/// Django's `SphereUnsubscribeTokenPayload`: whose mail from which sphere the link stops.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Unsubscribe {
    pub(crate) user_id: i64,
    pub(crate) sphere_id: i64,
    pub(crate) sphere_name: String,
}

impl Unsubscribe {
    /// The signed token, its JSON in the payload model's field order as Django writes it.
    pub(crate) fn dumps(&self, now: Timestamp) -> String {
        let json = format!(
            "{{\"user_id\":{},\"sphere_id\":{},\"sphere_name\":{}}}",
            self.user_id,
            self.sphere_id,
            serde_json::Value::String(self.sphere_name.clone())
        );
        let secret = laravel::config().section::<Django>().secret_key.clone();
        django_session::dumps(&json, SALT, &secret, now.as_second())
    }

    fn loads(token: &str) -> Option<Self> {
        let secret = laravel::config().section::<Django>().secret_key.clone();
        let payload = django_session::loads(token, SALT, &secret, 0, i64::MAX)?;
        Some(Self {
            user_id: payload.get("user_id")?.as_i64()?,
            sphere_id: payload.get("sphere_id")?.as_i64()?,
            sphere_name: payload.get("sphere_name")?.as_str()?.to_owned(),
        })
    }
}

/// Django's `_SphereSubscriptionMail.footer` and `headers`: why the mail came, the page that
/// stops it, the sender's postal address, and RFC 8058's one-click unsubscribe.
pub(crate) fn subscription_mail(
    locale: Locale,
    (to, subject, body): (String, String, String),
    unsubscribe: &Unsubscribe,
    (root_domain, now): (&str, Timestamp),
) -> Mail {
    let token = unsubscribe.dumps(now);
    let origin = crate::deployment::link_origin(root_domain);
    let page = format!("{origin}/dashboard/unsubscribe/{token}/");
    let confirm = format!("{origin}/dashboard/unsubscribe/{token}/do/unsubscribe");
    let mut footer = vec![
        locale
            .t("You get this email because you subscribe to %(sphere)s.")
            .replace("%(sphere)s", &unsubscribe.sphere_name),
        locale.t("Unsubscribe: %(url)s").replace("%(url)s", &page),
    ];
    footer.extend(crate::deployment::mail_postal_address());
    let mut mail = Mail::new(to, subject, format!("{body}\n\n-- \n{}", footer.join("\n")));
    mail.headers = vec![
        ("List-Unsubscribe".to_owned(), format!("<{confirm}>")),
        (
            "List-Unsubscribe-Post".to_owned(),
            "List-Unsubscribe=One-Click".to_owned(),
        ),
    ];
    mail
}

#[derive(db::FromRow)]
struct Pending {
    id: i64,
    name: String,
    slug: String,
    sphere_id: i64,
    sphere_name: String,
    domain: String,
}

#[derive(db::FromRow)]
struct Recipient {
    subscription_id: i64,
    user_id: i64,
    muted: bool,
    consented_at: Option<Stamp>,
    email: String,
    email_verified: bool,
    language: String,
}

/// Django's `SphereSubscriptionService.announce_published_events`: each listed public event of
/// a non-private sphere, not yet over and not yet announced, is stamped in the same transaction
/// as its bells and mails to the sphere's followers who confirmed they are 16 or older. Every
/// pending event is stamped, subscribers or not, so the sweep never revisits it.
pub(crate) async fn announce_published_events(now: Timestamp) -> laravel::Result<u64> {
    let at = stored(now);
    let pending: Vec<Pending> = db::query!(
        "SELECT e.id AS id, e.name AS name, e.slug AS slug, e.sphere_id AS sphere_id, s.name AS sphere_name,
                d.domain AS domain
           FROM event e JOIN sphere s ON s.id = e.sphere_id JOIN django_site d ON d.id = s.site_id
          WHERE e.publication_time IS NOT NULL AND e.publication_time <= {at} AND e.visibility = 'public'
            AND e.subscribers_announced_at IS NULL AND e.end_time >= {at} AND s.visibility <> 'private'
            AND e.deleted_at IS NULL
          ORDER BY e.publication_time, e.id"
    )
    .select_as()
    .await?;
    let root_domain = crate::http::context::root_domain().await?;
    let mut announced: u64 = 0;
    for event in pending {
        let claimed = write::transaction(async |tx| {
            let event_id = event.id;
            let marked = db::query!(
                tx,
                "UPDATE event SET subscribers_announced_at = {at}
                  WHERE id = {event_id} AND subscribers_announced_at IS NULL"
            )
            .update()
            .await?;
            if marked == 0 {
                return Ok(0);
            }
            let sphere_id = event.sphere_id;
            // NOTE: a subscription whose account has no 16+ range is kept and hears nothing
            // about new events. The root sphere is the page's own home, not a subscription.
            let recipients: Vec<Recipient> = db::query!(
                "SELECT ns.id AS subscription_id, u.id AS user_id, ns.muted AS muted,
                        ns.email_consent_time AS consented_at, u.email AS email,
                        u.email_verified AS email_verified, u.language AS language
                   FROM notification_subscription ns JOIN \"user\" u ON u.id = ns.user_id
                   JOIN sphere s ON s.id = ns.sphere_id
                  WHERE ns.sphere_id = {sphere_id} AND s.site_id <> 1 AND u.age_band = '16_plus'
                  ORDER BY ns.id"
            )
            .select_as()
            .await?;
            for recipient in recipients
                .into_iter()
                .filter(|recipient| subscriptions::follows(recipient.muted, recipient.consented_at.is_some()))
            {
                tell(&event, recipient, (&root_domain, now)).await?;
            }
            crate::note!(event_id, sphere_id, "event announced to sphere subscribers");
            Ok(marked)
        })
        .await?;
        announced = announced.saturating_add(claimed);
    }
    Ok(announced)
}

/// The bell's title and body for a published event, in `locale`.
pub(crate) fn announcement(locale: Locale, sphere_name: &str, event_name: &str) -> (String, String) {
    let title = bell::title(
        &locale
            .t("%(sphere)s announced %(event)s")
            .replace("%(sphere)s", sphere_name)
            .replace("%(event)s", event_name),
    );
    let body = locale
        .t("You subscribe to %(sphere)s. Its programme for %(event)s is up — open it to see what is on and sign up.")
        .replace("%(sphere)s", sphere_name)
        .replace("%(event)s", event_name);
    (title, body)
}

/// Django's `notify_sphere_event_published` for one follower: the bell unless it is muted, then
/// the mail to a proven address if they agreed to email, both in the announcing transaction.
async fn tell(event: &Pending, recipient: Recipient, (root_domain, now): (&str, Timestamp)) -> laravel::Result<()> {
    let at = stored(now);
    let url = format!(
        "{}/event/{}/",
        crate::deployment::link_origin(&event.domain),
        event.slug
    );
    let payload = serde_json::json!({ "event_slug": event.slug }).to_string();
    let locale = Locale::of(&recipient.language);
    let (title, body) = announcement(locale, &event.sphere_name, &event.name);
    let user_id = recipient.user_id;
    if !recipient.muted {
        bell::ring(
            user_id,
            Bell {
                kind: "sphere_event_published",
                title: &title,
                body: &body,
                url: &url,
                payload: &payload,
            },
            &at,
        )
        .await?;
    }
    let Some(consented_at) = recipient.consented_at else {
        return Ok(());
    };
    if !recipient.email_verified || recipient.email.is_empty() {
        crate::note!(user_id, "No deliverable address for promotional notification");
        return Ok(());
    }
    let unsubscribe = Unsubscribe {
        user_id,
        sphere_id: event.sphere_id,
        sphere_name: event.sphere_name.clone(),
    };
    let mail = subscription_mail(
        locale,
        (recipient.email, title, format!("{body}\n\n{url}")),
        &unsubscribe,
        (root_domain, now),
    );
    jobs::dispatch(&Job::PromotionalMail {
        subscription_id: recipient.subscription_id,
        user_id,
        consented_at,
        mail,
    })
    .await
}

/// Django's `_SphereSubscriptionMail._authorized`, checked again as the mail goes: consent
/// withdrawn since (given again, it has a new time), or an account no longer 16 or older, stops it.
pub(crate) async fn still_authorized(
    (subscription_id, user_id): (i64, i64),
    consented_at: &Stamp,
) -> laravel::Result<bool> {
    Ok(db::query!(
        "SELECT COUNT(*) FROM notification_subscription ns JOIN \"user\" u ON u.id = ns.user_id
          WHERE ns.id = {subscription_id} AND ns.user_id = {user_id} AND u.age_band = '16_plus'
            AND ns.email_consent_time = {consented_at}"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0)
        > 0)
}

/// What the unsubscribe page shows (Django's `dashboard/unsubscribe.html`).
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum SphereUnsubscribe {
    Broken,
    Confirm,
    Done,
}

async fn page(
    context: &Context,
    token: &str,
    sphere_name: Option<String>,
    state: SphereUnsubscribe,
) -> laravel::Result<Response> {
    set_title(context, &context.locale.t("Email subscription"), true);
    let shell = shell(context).await?;
    let mut response = inertia::render(
        "Dashboard/Unsubscribe",
        props! {
            shell,
            state,
            sphere_name => sphere_name.unwrap_or_default(),
            action => format!("/dashboard/unsubscribe/{token}/do/unsubscribe"),
        },
    )
    .into_response();
    if state == SphereUnsubscribe::Broken {
        *response.status_mut() = StatusCode::NOT_FOUND;
    }
    Ok(response)
}

/// Django's `UnsubscribePageView`: asks first, since mail scanners prefetch links.
/// Django's `UnsubscribeActionView.get`: a prefetch or a pasted action link changes nothing
/// and lands on the page that asks.
pub(crate) async fn to_page(Params(token): Params<String>) -> laravel::Result<Response> {
    let token = percent::path(&token);
    Ok(Redirect::to(format!("/dashboard/unsubscribe/{token}/")).into_response())
}

pub(crate) async fn show(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    match Unsubscribe::loads(&token) {
        Some(payload) => page(&context, &token, Some(payload.sphere_name), SphereUnsubscribe::Confirm).await,
        None => page(&context, &token, None, SphereUnsubscribe::Broken).await,
    }
}

/// Django's `UnsubscribeActionView.post`: the signed link, not a session, names whose mail stops.
pub(crate) async fn confirm(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let input = crate::http::handlers::crowd::fields(&request)?;
    if input.get("List-Unsubscribe").map(String::as_str) != Some("One-Click") {
        return Ok(Redirect::to(format!("/dashboard/unsubscribe/{token}/")).into_response());
    }
    let Some(payload) = Unsubscribe::loads(&token) else {
        tracing::warn!("Unsubscribe refused: bad token");
        return page(&context, &token, None, SphereUnsubscribe::Broken).await;
    };
    let (user_id, sphere_id) = (payload.user_id, payload.sphere_id);
    let stopped = db::query!(
        "UPDATE notification_subscription SET email_consent_time = NULL
          WHERE sphere_id = {sphere_id} AND user_id = {user_id} AND email_consent_time IS NOT NULL"
    )
    .update()
    .await?;
    crate::note!(user_id, sphere_id, stopped, "Unsubscribed from email");
    page(&context, &token, Some(payload.sphere_name), SphereUnsubscribe::Done).await
}
