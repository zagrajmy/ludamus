use laravel::db;
use laravel::head::{self, Head};
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::feed::placeholder_cover_url;
use crate::http::shell::{Preview, set_preview, shell};

pub(crate) const CONTACT_EMAIL: &str = "kontakt@zagrajmy.net";
const CONVENTION_SUBDOMAINS: [&str; 3] = ["kapitularz", "bachanalia", "o2f"];

#[derive(db::FromRow)]
struct ConventionRow {
    name: String,
    domain: String,
    event_id: i64,
    event_slug: String,
    cover_image: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Convention {
    pub(crate) name: String,
    pub(crate) domain: String,
    pub(crate) event_slug: String,
    pub(crate) cover_url: String,
}

#[derive(Serialize, TS, db::FromRow)]
#[ts(export, rename = "SiteStats")]
pub(crate) struct Stats {
    pub(crate) events: i64,
    pub(crate) sessions: i64,
}

/// The showcased conventions, in the order the landing page names them.
pub(crate) async fn conventions(context: &Context) -> laravel::Result<Vec<Convention>> {
    let domains: Vec<String> = CONVENTION_SUBDOMAINS
        .iter()
        .map(|subdomain| format!("{subdomain}.{}", context.root_sphere.domain))
        .collect();
    let now = context.now_stored();
    let mut rows: Vec<ConventionRow> = db::query!(
        "SELECT sphere.name AS name, django_site.domain AS domain,
                newest.id AS event_id, newest.slug AS event_slug,
                newest.cover_image AS cover_image
         FROM sphere
         JOIN django_site ON django_site.id = sphere.site_id
         JOIN event newest ON newest.id = (
           SELECT event.id FROM event
           WHERE event.sphere_id = sphere.id AND event.publication_time IS NOT NULL
             AND event.publication_time <= {now} AND event.visibility = 'public'
             AND event.deleted_at IS NULL
           ORDER BY event.start_time DESC, event.id DESC LIMIT 1
         )
         WHERE sphere.visibility = 'public' AND django_site.domain IN ({...domains})"
    )
    .select_as()
    .await?;
    rows.sort_by_key(|row| domains.iter().position(|domain| *domain == row.domain));
    Ok(rows
        .into_iter()
        .map(|row| Convention {
            cover_url: if row.cover_image.is_empty() {
                placeholder_cover_url(row.event_id)
            } else {
                crate::uploads::url(&row.cover_image)
            },
            name: row.name,
            domain: row.domain,
            event_slug: row.event_slug,
        })
        .collect())
}

pub(crate) async fn stats() -> laravel::Result<Stats> {
    db::query!(
        "SELECT (SELECT COUNT(*) FROM event WHERE deleted_at IS NULL) AS events,
                (SELECT COUNT(*) FROM session WHERE deleted_at IS NULL) AS sessions"
    )
    .select_one_as()
    .await?
    .or_abort(500)
}

/// On a convention's domain Django's `about` answers with a permanent redirect to the root
/// domain's copy: the page is about Zagrajmy, and one address keeps it out of every sphere.
pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if !context.is_root_sphere() {
        return Ok(Redirect::to(format!("{}/about/", context.root_origin()))
            .permanent()
            .into_response());
    }
    let shell = shell(&context).await?;
    let conventions = conventions(&context).await?;
    let stats = stats().await?;
    let locale = context.locale;
    let title = locale.t("About Zagrajmy");
    let description = locale.t(
        "Zagrajmy is an event programme platform that runs proposals, the schedule, enrollment, and print for organizers of conventions, conferences, and meetups.",
    );
    head::merge(Head::new().exact_title(title.clone()));
    set_preview(
        &context,
        &Preview {
            title: &title,
            description: &description,
            image: None,
        },
    );

    Ok(inertia::render(
        "About",
        props! { shell, conventions, stats, contactEmail => CONTACT_EMAIL },
    )
    .into_response())
}
