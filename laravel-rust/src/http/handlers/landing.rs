//! The root sphere's pitch for visitors, with the live evidence behind it.

use laravel::head::{self, Head};
use laravel::inertia::{Page, props};

use crate::http::context::Context;
use crate::http::handlers::about::{CONTACT_EMAIL, conventions, stats};
use crate::http::handlers::feed::{encounter_items, encounters};
use crate::http::shell::{Preview, set_preview, shell};

/// How many open encounters the landing lists before sending you to the feed.
const LANDING_ENCOUNTERS: usize = 4;

pub(crate) async fn show(context: Context) -> laravel::Result<Page> {
    let now = context.now.to_zoned_datetime(context.zone.clone());
    let encounters_enabled = context.sphere.encounters_policy != "none";
    let mut upcoming = encounters(&context, true).await?;
    upcoming.truncate(LANDING_ENCOUNTERS);
    let encounters: Vec<_> = encounter_items(&context, &now, upcoming)
        .into_iter()
        .map(|dated| dated.item)
        .collect();
    let conventions = conventions(&context).await?;
    let stats = stats().await?;
    let shell = shell(&context).await?;
    let title = context.locale.t("Zagrajmy • conventions and events");
    head::merge(Head::new().exact_title(title.clone()));
    set_preview(
        &context,
        &Preview {
            title: &title,
            description: &context.locale.t(
                "Zagrajmy runs your event programme: proposals, review, the schedule, the event page, enrollment with waiting lists, and print. Write to us: kontakt@zagrajmy.net",
            ),
            image: None,
        },
    );

    Ok(laravel::inertia::render(
        "Landing",
        props! {
            shell,
            conventions,
            stats,
            encounters,
            encountersEnabled => encounters_enabled,
            contactEmail => CONTACT_EMAIL,
        },
    ))
}
