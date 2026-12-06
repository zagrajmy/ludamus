use laravel::db;
use laravel::head::{self, Head};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde::Serialize;

use crate::http::context::Context;
use crate::http::shell::{Preview, set_preview, shell};

pub const CONTACT_EMAIL: &str = "kontakt@zagrajmy.net";
const CONVENTION_SUBDOMAINS: [&str; 3] = ["kapitularz", "bachanalia", "o2f"];

#[derive(Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Convention {
    pub name: String,
    pub domain: String,
    pub event_slug: String,
    pub cover_image: Option<String>,
}

#[derive(Serialize, db::FromRow)]
pub struct Stats {
    pub events: i64,
    pub sessions: i64,
}

/// The showcased conventions, in the order the landing page names them.
pub async fn conventions(context: &Context) -> laravel::Result<Vec<Convention>> {
    let domains: Vec<String> = CONVENTION_SUBDOMAINS
        .iter()
        .map(|subdomain| format!("{subdomain}.{}", context.root_sphere.domain))
        .collect();
    let now = context.now_stored();
    let mut rows: Vec<Convention> = db::query!(
        "SELECT sphere.name AS name, django_site.domain AS domain,
                newest.slug AS event_slug,
                CASE WHEN newest.cover_image = '' THEN NULL ELSE '/media/' || newest.cover_image END AS cover_image
         FROM sphere
         JOIN django_site ON django_site.id = sphere.site_id
         JOIN event newest ON newest.id = (
           SELECT event.id FROM event
           WHERE event.sphere_id = sphere.id AND event.publication_time IS NOT NULL
             AND event.publication_time <= {now} AND event.visibility = 'public'
           ORDER BY event.start_time DESC LIMIT 1
         )
         WHERE sphere.visibility = 'public' AND django_site.domain IN ({...domains})"
    )
    .select_as()
    .await?;
    rows.sort_by_key(|row| domains.iter().position(|domain| *domain == row.domain));
    Ok(rows)
}

pub async fn stats() -> laravel::Result<Stats> {
    db::query!(
        "SELECT (SELECT COUNT(*) FROM event) AS events,
                (SELECT COUNT(*) FROM session WHERE deleted_at IS NULL) AS sessions"
    )
    .select_one_as()
    .await?
    .or_abort(500)
}

pub async fn show(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    let shell = shell(&context).await?;
    let conventions = conventions(&context).await?;
    let stats = stats().await?;
    let locale = context.locale;
    let title = locale.t("About Zagrajmy");
    let description = locale.t(
        "Zagrajmy is an event programme platform that runs proposals, the schedule, enrollment, and print for organizers of conventions, conferences, and meetups.",
    );
    head::merge(Head::new().exact_title(title.clone()));
    set_preview(&context, &Preview { title: &title, description: &description, image: None });

    Ok(inertia::render(
        "About",
        props! { shell, conventions, stats, contactEmail => CONTACT_EMAIL },
    ))
}
