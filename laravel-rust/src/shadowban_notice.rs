//! Django's `ShadowbanService.notify_signups` and `notify_shadowbanned_signup`: when someone
//! signs up to a scheduled session, each person who shadowbanned them and presents in the event,
//! or holds any place in that session, hears about it (bell and, to a proven address, mail).
//! The person who signed up is told nothing.

use std::collections::BTreeMap;

use laravel::db;

use crate::bell::{self, Bell};
use crate::http::context::Locale;

#[derive(db::FromRow)]
struct Signup {
    event_slug: String,
    event_name: String,
    session_title: String,
}

#[derive(db::FromRow)]
struct Hit {
    recipient_id: i64,
    banned_id: i64,
    in_session: bool,
}

/// What one recipient is told: names that signed up to the event and to their own session.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Names {
    pub(crate) event: Vec<String>,
    pub(crate) session: Vec<String>,
}

/// The title and body Django's `notify_shadowbanned_signup` writes, in `locale`.
#[must_use]
pub(crate) fn copy(locale: Locale, event_name: &str, session_title: &str, names: &Names) -> (String, String) {
    let title = if names.session.is_empty() {
        locale
            .t("A shadowbanned player joined %(event)s")
            .replace("%(event)s", event_name)
    } else {
        locale
            .t("A shadowbanned player joined %(session)s with you")
            .replace("%(session)s", session_title)
    };
    let mut parts = Vec::new();
    if !names.session.is_empty() {
        parts.push(
            locale
                .t("Someone you shadowbanned signed up to %(session)s, where you are playing: %(players)s.")
                .replace("%(session)s", session_title)
                .replace("%(players)s", &names.session.join(", ")),
        );
    }
    if !names.event.is_empty() {
        parts.push(
            locale
                .t("Someone you shadowbanned signed up to %(event)s: %(players)s.")
                .replace("%(event)s", event_name)
                .replace("%(players)s", &names.event.join(", ")),
        );
    }
    parts.push(locale.t("They have not been notified. Review the event if you need to."));
    (title, parts.join(" "))
}

/// Tells each recipient about the fresh signups (`signed_up`: user id and the name the enroll
/// page showed), in the surrounding transaction. `origin` is the sphere's, for the event link.
///
/// # Errors
///
/// Returns the database's error, which rolls the signup back with it.
pub(crate) async fn notify_signups(session_id: i64, signed_up: &[(i64, String)], origin: &str) -> laravel::Result<()> {
    if signed_up.is_empty() {
        return Ok(());
    }
    // NOTE: Django reads the session through its agenda item: an unscheduled session warns nobody.
    let Some(signup): Option<Signup> = db::query!(
        "SELECT e.slug AS event_slug, e.name AS event_name, s.title AS session_title
           FROM agenda_item a JOIN session s ON s.id = a.session_id JOIN event e ON e.id = s.event_id
          WHERE a.session_id = {session_id}"
    )
    .select_one_as()
    .await?
    else {
        return Ok(());
    };
    let ids: Vec<i64> = signed_up.iter().map(|(id, _)| *id).collect();
    // Presenters of a scheduled session in the event, then anyone holding a place in this one
    // (waiting included); a pair in both counts as in the session.
    let hits: Vec<Hit> = db::query!(
        "SELECT recipient_id, banned_id, 1 = MAX(place) AS in_session FROM (
            SELECT b.owner_id AS recipient_id, b.target_id AS banned_id, 0 AS place
              FROM shadowban b
             WHERE b.target_id IN ({...ids})
               AND EXISTS (SELECT 1 FROM session p JOIN agenda_item pa ON pa.session_id = p.id
                            WHERE p.presenter_id = b.owner_id
                              AND p.event_id = (SELECT event_id FROM session WHERE id = {session_id}))
            UNION ALL
            SELECT b.owner_id, b.target_id, 1
              FROM shadowban b
             WHERE b.target_id IN ({...ids})
               AND EXISTS (SELECT 1 FROM session_participant sp
                            WHERE sp.session_id = {session_id} AND sp.user_id = b.owner_id)
         ) hits GROUP BY recipient_id, banned_id ORDER BY recipient_id, banned_id"
    )
    .select_as()
    .await?;
    let name_of: BTreeMap<i64, &str> = signed_up.iter().map(|(id, name)| (*id, name.as_str())).collect();
    let mut told: BTreeMap<i64, Names> = BTreeMap::new();
    for hit in hits {
        let Some(name) = name_of.get(&hit.banned_id) else {
            continue;
        };
        let names = told.entry(hit.recipient_id).or_default();
        let list = if hit.in_session {
            &mut names.session
        } else {
            &mut names.event
        };
        list.push((*name).to_owned());
    }
    let url = format!("{origin}/event/{}/", signup.event_slug);
    let payload = serde_json::json!({ "event_slug": signup.event_slug }).to_string();
    for (recipient_id, names) in told {
        let locale = bell::language(recipient_id).await?;
        let (title, body) = copy(locale, &signup.event_name, &signup.session_title, &names);
        bell::deliver(
            recipient_id,
            Bell {
                kind: "shadowbanned_signup",
                title: &title,
                body: &body,
                url: &url,
                payload: &payload,
            },
            &crate::http::context::stored(laravel::now().timestamp()),
        )
        .await?;
        crate::note!(recipient_id, session_id, "shadowbanned signup notice queued");
    }
    Ok(())
}
