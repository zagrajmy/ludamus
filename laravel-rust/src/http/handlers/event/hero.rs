//! The event page's header: dates, status pills, ticket and calendar links.

use std::collections::HashSet;

use laravel::time::{Timestamp, ZonedDateTime};
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::handlers::event::rows::{EventRow, Window};
use crate::http::handlers::event::{EventMoment, iso, timestamp};
use crate::{dates, markdown};

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct StatusPill {
    pub(super) label: String,
    #[ts(type = "\"ended\" | \"enrollment\" | \"live\" | \"proposals\" | \"upcoming\"")]
    tone: &'static str,
    pub(super) icon: Option<&'static str>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(super) enum CoverTools {
    Top,
    Bottom,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct Hero {
    pub(super) name: String,
    pub(super) slug: String,
    pub(super) description_html: String,
    pub(super) cover_url: Option<String>,
    cover_tools: CoverTools,
    #[serde(flatten)]
    pub(super) when: HeroWhen,
    address_lines: Vec<String>,
    address_query: String,
    google_calendar_url: String,
    maps_url: Option<String>,
    print_url: String,
    pub(super) is_ended: bool,
    pub(super) is_proposal_active: bool,
    is_unlisted: bool,
    pub(super) pills: Vec<StatusPill>,
    pub(super) tickets: HeroTickets,
}

/// What the hero offers of the ticket shop: Django's `ticket_shop` on the event page.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub(super) struct HeroTickets {
    pub(super) on_sale: bool,
    pub(super) has_tickets: bool,
    pub(super) viewer_tickets: i64,
}

/// When the event runs, in the forms the hero shows it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub(super) struct HeroWhen {
    start_iso: String,
    end_iso: String,
    same_day: bool,
    day_label: String,
    start_short: String,
    end_short: String,
    pub(super) start_time: String,
    pub(super) end_time: String,
}

pub(super) struct Access {
    pub(super) open_window_ids: Vec<i64>,
    pub(super) opens_at: Option<Timestamp>,
    pub(super) limits_to_end_time: bool,
    pub(super) banners: Vec<String>,
}

/// Django's `short_date`: "Sat Dec 26" in English, "So 26 gru" in Polish.
pub(super) fn short_date(locale: Locale, at: &ZonedDateTime) -> String {
    let format = match locale {
        Locale::En => "D M j",
        Locale::Pl => "D j b",
    };
    dates::render(locale, at, format)
}

/// Django's `viewer_access`: the windows this viewer may use (open to everyone, or restricted
/// to pass holders and `configured` holds a pass there), and the next of them to open.
pub(super) fn access(windows: &[Window], now: Timestamp, configured: &HashSet<i64>) -> Access {
    let usable: Vec<&Window> = windows
        .iter()
        .filter(|window| !window.restrict_to_configured_users || configured.contains(&window.id))
        .collect();
    let open = |window: &Window| timestamp(&window.start_time) <= now && now < timestamp(&window.end_time);
    let opened: Vec<&Window> = windows.iter().filter(|window| open(window)).collect();
    Access {
        open_window_ids: usable
            .iter()
            .filter(|window| open(window))
            .map(|window| window.id)
            .collect(),
        opens_at: usable
            .iter()
            .map(|window| timestamp(&window.start_time))
            .filter(|start| *start > now)
            .min(),
        limits_to_end_time: opened.iter().any(|window| window.limit_to_end_time),
        banners: opened
            .iter()
            .filter(|window| !window.banner_text.is_empty())
            .map(|window| window.banner_text.clone())
            .collect(),
    }
}

pub(super) fn opens_label(context: &Context, opens_at: Timestamp) -> String {
    let local = opens_at.to_zoned_datetime(context.zone.clone());
    context
        .locale
        .t("Your enrollment opens %(day)s at %(time)s")
        .replace("%(day)s", &short_date(context.locale, &local))
        .replace("%(time)s", &format!("{}:{:02}", local.hour(), local.minute()))
}

pub(super) fn status_pills(
    context: &Context,
    is_live: bool,
    is_ended: bool,
    proposals: bool,
    access: &Access,
) -> Vec<StatusPill> {
    let locale = context.locale;
    let mut pills = Vec::new();
    if is_live {
        pills.push(StatusPill {
            label: locale.t("Happening now!"),
            tone: "live",
            icon: None,
        });
    } else if is_ended {
        pills.push(StatusPill {
            label: locale.t("Completed"),
            tone: "ended",
            icon: Some("check-circle"),
        });
    }
    if !access.open_window_ids.is_empty() {
        pills.push(StatusPill {
            label: locale.t("Enrollment Open"),
            tone: "enrollment",
            icon: Some("user-plus"),
        });
    } else if let Some(opens_at) = access.opens_at {
        pills.push(StatusPill {
            label: opens_label(context, opens_at),
            tone: "upcoming",
            icon: Some("clock"),
        });
    }
    if proposals {
        pills.push(StatusPill {
            label: locale.t("Proposals Open"),
            tone: "proposals",
            icon: Some("light-bulb"),
        });
    }
    if !is_live && !is_ended && access.opens_at.is_none() {
        pills.push(StatusPill {
            label: locale.t("Upcoming"),
            tone: "upcoming",
            icon: Some("clock"),
        });
    }
    pills.truncate(2);
    pills
}

pub(super) fn google_calendar_url(context: &Context, event: &EventRow, start: Timestamp, end: Timestamp) -> String {
    let utc = |at: Timestamp| at.strftime("%Y%m%dT%H%M%SZ").to_string();
    let details = format!("{}/event/{}/", context.sphere_origin(), event.slug);
    let mut query = vec![
        ("action", "TEMPLATE".to_owned()),
        ("text", event.name.clone()),
        ("dates", format!("{}/{}", utc(start), utc(end))),
        ("details", details),
    ];
    let address = event
        .address
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>();
    if !address.is_empty() {
        query.push(("location", address.join(", ")));
    }
    let encoded = query
        .into_iter()
        .map(|(key, value)| format!("{key}={}", form_encode(&value)))
        .collect::<Vec<_>>()
        .join("&");
    format!("https://calendar.google.com/calendar/render?{encoded}")
}

/// `urllib.parse.urlencode`'s quoting: spaces as `+`, the unreserved set kept.
pub(super) fn form_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(byte).to_string(),
            b' ' => "+".to_owned(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

/// Django's `urlencode` filter, which keeps `/` and turns a space into `%20`.
pub(super) fn path_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => char::from(byte).to_string(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

pub(super) fn hero_when(locale: Locale, local_start: &ZonedDateTime, local_end: &ZonedDateTime) -> HeroWhen {
    HeroWhen {
        start_iso: iso(local_start),
        end_iso: iso(local_end),
        same_day: local_start.date() == local_end.date(),
        day_label: dates::render(locale, local_start, "l, j E"),
        start_short: short_date(locale, local_start),
        end_short: short_date(locale, local_end),
        start_time: format!("{}:{:02}", local_start.hour(), local_start.minute()),
        end_time: format!("{}:{:02}", local_end.hour(), local_end.minute()),
    }
}

pub(super) fn hero(
    context: &Context,
    event: &EventRow,
    moment: &EventMoment,
    access: &Access,
    tickets: HeroTickets,
) -> Hero {
    let local_start = moment.start.to_zoned_datetime(context.zone.clone());
    let local_end = moment.end.to_zoned_datetime(context.zone.clone());
    let address_lines: Vec<String> = event.address.lines().map(str::to_owned).collect();
    Hero {
        description_html: if event.description.is_empty() {
            String::new()
        } else {
            markdown::to_html(&event.description)
        },
        cover_url: (!event.cover_image.is_empty()).then(|| crate::uploads::url(&event.cover_image)),
        cover_tools: if event.cover_buttons_at_bottom {
            CoverTools::Bottom
        } else {
            CoverTools::Top
        },
        when: hero_when(context.locale, &local_start, &local_end),
        address_query: path_encode(&address_lines.join(", ")),
        address_lines,
        google_calendar_url: google_calendar_url(context, event, moment.start, moment.end),
        maps_url: event.has_maps.then(|| format!("/event/{}/maps/", event.slug)),
        print_url: format!("/event/{}/print/", event.slug),
        is_ended: moment.is_ended,
        is_proposal_active: moment.is_proposal_active,
        is_unlisted: event.visibility == "unlisted",
        pills: status_pills(
            context,
            moment.is_live,
            moment.is_ended,
            moment.is_proposal_active,
            access,
        ),
        name: event.name.clone(),
        slug: event.slug.clone(),
        tickets,
    }
}
