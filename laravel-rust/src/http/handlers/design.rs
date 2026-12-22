//! Django's `DesignPageView`, the Tessera preview at `/design/`: the components drawn with
//! made-up data, so their worst cases can be looked at without an event that has them.

use laravel::head::{self, Head};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::time::SignedDuration;
use laravel::time::civil::Date;
use laravel::time::tz::TimeZone;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::handlers::feed::FeedItem;
use crate::http::shell::shell;

/// Django's `design_fixtures`: the parts of the made-up cards that hang on today's date.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DesignPreview {
    /// Django's `mock_event_info`: an event a week away, with proposals open.
    event: FeedItem,
    /// Django's `mock_session_proposal`: the evening a week away, then the next morning.
    first_offer: String,
    more_offers: Vec<String>,
}

const WEEK: SignedDuration = SignedDuration::from_hours(7 * 24);
const DAY: SignedDuration = SignedDuration::from_hours(24);
const EVENT_HOURS: SignedDuration = SignedDuration::from_hours(6);

fn preview(context: &Context) -> laravel::Result<DesignPreview> {
    let locale = context.locale;
    let now = context.now.to_zoned_datetime(context.zone.clone());
    let start = now.checked_add(WEEK)?;
    let end = start.checked_add(EVENT_HOURS)?;
    let first_day = context.now.checked_add(WEEK)?.to_zoned_datetime(TimeZone::UTC).date();
    let offer = |day: Date, part: &str, format: &str| -> laravel::Result<String> {
        let noon = day.at(12, 0, 0, 0).to_zoned_datetime(context.zone.clone())?;
        Ok(format!("{} {}", dates::render(locale, &noon, format), locale.t(part)))
    };
    Ok(DesignPreview {
        event: FeedItem::Event {
            slug: "design-preview".to_owned(),
            name: "Design Preview Event".to_owned(),
            description_text: "Design system preview event. Use this to debug the event card in isolation.".to_owned(),
            cover_url: "/static/placeholder-images/01.webp".to_owned(),
            leaf: dates::leaf(locale, &start, Some(&end), &now),
            session_count: 12,
            is_link_only: false,
            is_unpublished: false,
            is_proposal_active: true,
        },
        first_offer: offer(first_day, "evening", "D, j M")?,
        more_offers: vec![offer(first_day.checked_add(DAY)?, "morning", "l, j E")?],
    })
}

pub(crate) async fn show(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    let shell = shell(&context).await?;
    let preview = preview(&context)?;
    head::merge(Head::new().exact_title("Tessera".to_owned()));
    Ok(inertia::render("Design", props! { shell, preview }))
}
