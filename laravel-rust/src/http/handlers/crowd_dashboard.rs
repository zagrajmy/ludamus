//! Django's `DashboardPageView`, in part: the sessions the member holds or waits for under
//! "Coming up", and the events they took part in under "Past events".
//!
//! TODO: bookmarks, encounters, the sessions a member organises or runs, the "Show more"
//! fold, the spheres and the offer claim are not ported yet.

use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::shell::{set_title, shell};

/// Django's `DashboardCardDTO.role` for the rows ported so far.
#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "DashboardRole")]
pub(crate) enum Role {
    SignedUp,
    Waitlisted,
    Offered,
    Attended,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DashboardCard {
    title: String,
    url: String,
    when: String,
    origin_name: String,
    place: String,
    role: Role,
}

#[derive(db::FromRow)]
struct AgendaRow {
    session_id: i64,
    title: String,
    status: String,
    start_time: String,
    offer_expires_at: Option<String>,
    event_name: String,
    event_slug: String,
    domain: String,
    place: Option<String>,
}

#[derive(db::FromRow)]
struct PastRow {
    event_name: String,
    event_slug: String,
    start_time: String,
    sphere_name: String,
    domain: String,
}

/// Django's `card_date_format`, and `j E Y` where the row is history.
const CARD_FORMAT: &str = "j E, H:i";
const PAST_FORMAT: &str = "j E Y";

fn shown(context: &Context, stored: &str, format: &str) -> String {
    context
        .local(stored)
        .map_or_else(String::new, |at| dates::render(context.locale, &at, format))
}

impl AgendaRow {
    fn card(self, context: &Context) -> DashboardCard {
        let role = match self.status.as_str() {
            "waiting" => Role::Waitlisted,
            "offered" => Role::Offered,
            _ => Role::SignedUp,
        };
        let deadline = self
            .offer_expires_at
            .as_deref()
            .map_or_else(String::new, |at| shown(context, at, CARD_FORMAT));
        DashboardCard {
            title: self.title,
            url: format!(
                "http://{}/event/{}/?session={}",
                self.domain, self.event_slug, self.session_id
            ),
            when: shown(context, &self.start_time, CARD_FORMAT),
            origin_name: self.event_name,
            place: if matches!(role, Role::Offered) {
                deadline
            } else {
                self.place.unwrap_or_default()
            },
            role,
        }
    }
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Err(response) = signed_in(&context) {
        return Ok(response);
    }
    if !context.is_root_sphere() {
        return Err(laravel::abort(404));
    }
    Ok(page(&context).await?.into_response())
}

/// The root domain's page for a signed-in member.
pub(crate) async fn page(context: &Context) -> laravel::Result<Page> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Err(laravel::abort(404));
    };
    let (user_id, now) = (viewer.id, context.now_stored());
    let agenda: Vec<AgendaRow> = db::query!(
        "SELECT s.id AS session_id, s.title AS title, p.status AS status, a.start_time AS start_time,
                p.offer_expires_at AS offer_expires_at, e.name AS event_name, e.slug AS event_slug,
                site.domain AS domain, sp.name AS place
           FROM session_participant p
           JOIN session s ON s.id = p.session_id
           JOIN agenda_item a ON a.session_id = s.id
           JOIN event e ON e.id = s.event_id
           JOIN sphere ON sphere.id = e.sphere_id
           JOIN django_site site ON site.id = sphere.site_id
           LEFT JOIN space sp ON sp.id = a.space_id
          WHERE p.user_id = {user_id} AND p.status IN ('confirmed', 'waiting', 'offered')
            AND a.end_time > {now}
          ORDER BY a.start_time, s.id"
    )
    .select_as()
    .await?;
    let past: Vec<PastRow> = db::query!(
        "SELECT e.name AS event_name, e.slug AS event_slug, e.start_time AS start_time,
                sphere.name AS sphere_name, site.domain AS domain
           FROM event e
           JOIN sphere ON sphere.id = e.sphere_id
           JOIN django_site site ON site.id = sphere.site_id
          WHERE e.end_time <= {now} AND e.id IN
                (SELECT s.event_id FROM session_participant p JOIN session s ON s.id = p.session_id
                  WHERE p.user_id = {user_id} AND p.status = 'confirmed')
          ORDER BY e.start_time DESC, e.id DESC"
    )
    .select_as()
    .await?;
    let agenda: Vec<DashboardCard> = agenda.into_iter().map(|row| row.card(context)).collect();
    let past: Vec<DashboardCard> = past
        .into_iter()
        .map(|row| DashboardCard {
            url: format!("http://{}/event/{}/", row.domain, row.event_slug),
            when: shown(context, &row.start_time, PAST_FORMAT),
            title: row.event_name,
            origin_name: row.sphere_name,
            place: String::new(),
            role: Role::Attended,
        })
        .collect();
    set_title(context, &context.locale.t("Your dashboard"), false);
    let shell = shell(context).await?;
    Ok(inertia::render("Dashboard", props! { shell, agenda, past }))
}
