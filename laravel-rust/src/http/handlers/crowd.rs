//! What every page under `/crowd/profile/` shares (Django's `profile_base.html` and
//! `_profile_sidebar.html`): the signed-in guard and the sidebar with its section hints.

use std::collections::HashMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale, Viewer};
use crate::http::shell::{display_name, encode_next, gravatar};

/// Django's `LOGIN_URL`.
const LOGIN_URL: &str = "/crowd/login-required/";

/// Which sidebar row the page is (Django's `profile_active_tab`).
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum ProfileTab {
    Profile,
    Parties,
    Tickets,
    Safety,
    Notifications,
    Privacy,
    // The avatar page lights no row.
    Avatar,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ProfileSidebar {
    active: ProfileTab,
    name: String,
    email: String,
    avatar_url: Option<String>,
    personal_hint: String,
    parties_hint: String,
    // The pending invitations, as a badge on phones; none when there are none.
    parties_badge: Option<String>,
    safety_hint: String,
    notifications_hint: String,
    privacy_hint: String,
}

/// Django's `LoginRequiredMixin`: the signed-in viewer, or the redirect to sign in.
pub(crate) fn signed_in(context: &Context) -> Result<&Viewer, Response> {
    context.viewer.as_ref().ok_or_else(|| {
        let next = context
            .query
            .as_ref()
            .map_or_else(|| context.path.clone(), |query| format!("{}?{query}", context.path));
        Redirect::to(format!("{LOGIN_URL}?next={}", encode_next(&next))).into_response()
    })
}

/// A person's picture as Django's `display_avatar_url` picks it, the Gravatar fallback included.
#[derive(db::FromRow)]
pub(crate) struct AvatarRow {
    pub(crate) avatar_url: String,
    pub(crate) use_gravatar: bool,
    pub(crate) email: String,
}

impl AvatarRow {
    #[must_use]
    pub(crate) fn url(&self) -> Option<String> {
        if self.use_gravatar || self.avatar_url.is_empty() {
            gravatar(&self.email)
        } else {
            Some(self.avatar_url.clone())
        }
    }
}

#[derive(db::FromRow)]
struct Counts {
    parties: i64,
    pending_invites: i64,
    companions: i64,
    shadowbanned: i64,
    subscriptions: i64,
    muted: i64,
    email_unverified: bool,
    age_band: String,
}

fn count(value: i64) -> u64 {
    u64::try_from(value).unwrap_or_default()
}

/// `ngettext` with its one placeholder (the text before the first `)s`) filled in.
fn counted(locale: Locale, (singular, plural): (&str, &str), value: i64) -> String {
    let placeholder = singular.split_once(")s").map_or("", |(head, _)| head);
    locale
        .n(singular, plural, count(value))
        .replace(&format!("{placeholder})s"), &value.to_string())
}

impl Counts {
    fn parties_hint(&self, locale: Locale) -> String {
        if self.parties == 0 && self.companions == 0 {
            return locale.t("No parties yet");
        }
        let parties = counted(locale, ("%(parties)s party", "%(parties)s parties"), self.parties);
        let companions = counted(
            locale,
            ("%(companions)s companion", "%(companions)s companions"),
            self.companions,
        );
        locale
            .t("%(parties_count)s · %(companions_count)s")
            .replace("%(parties_count)s", &parties)
            .replace("%(companions_count)s", &companions)
    }

    fn notifications_hint(&self, locale: Locale) -> String {
        let spheres = counted(
            locale,
            ("%(spheres)s sphere", "%(spheres)s spheres"),
            self.subscriptions,
        );
        if self.muted > 0 {
            locale
                .t("%(spheres_count)s · %(muted)s muted")
                .replace("%(spheres_count)s", &spheres)
                .replace("%(muted)s", &self.muted.to_string())
        } else if self.subscriptions > 0 {
            spheres
        } else {
            locale.t("No subscriptions yet")
        }
    }
}

/// Django's `profile_summary` tag and the sidebar's hints.
pub(crate) async fn sidebar(context: &Context, viewer: &Viewer, active: ProfileTab) -> laravel::Result<ProfileSidebar> {
    let user_id = viewer.id;
    let counts: Counts = db::query!(
        "SELECT
           (SELECT COUNT(*) FROM party p WHERE p.leader_id = {user_id} OR p.id IN
              (SELECT m.party_id FROM party_membership m WHERE m.member_id = {user_id} AND m.status = 'active'))
             AS parties,
           (SELECT COUNT(*) FROM party_membership m WHERE m.member_id = {user_id} AND m.status = 'invited')
             AS pending_invites,
           (SELECT COUNT(*) FROM \"user\" c WHERE c.user_type = 'connected' AND c.manager_id = {user_id}) AS companions,
           (SELECT COUNT(*) FROM shadowban s WHERE s.owner_id = {user_id}) AS shadowbanned,
           (SELECT COUNT(*) FROM notification_subscription n WHERE n.user_id = {user_id}) AS subscriptions,
           (SELECT COUNT(*) FROM notification_subscription n WHERE n.user_id = {user_id} AND n.muted) AS muted,
           (u.pending_email <> '' OR (u.email <> '' AND NOT u.email_verified)) AS email_unverified,
           u.age_band AS age_band
         FROM \"user\" u WHERE u.id = {user_id}"
    )
    .select_one_as()
    .await?
    .ok_or_else(|| laravel::abort(404))?;
    let locale = context.locale;
    let personal_hint = locale.t(if counts.email_unverified {
        "Email not verified"
    } else {
        "Name, email, Discord"
    });
    let parties_hint = counts.parties_hint(locale);
    let parties_badge = (counts.pending_invites > 0).then(|| {
        counted(
            locale,
            ("%(invites)s invitation", "%(invites)s invitations"),
            counts.pending_invites,
        )
    });
    let safety_hint = if counts.shadowbanned > 0 {
        let forms = ("%(players)s shadowbanned player", "%(players)s shadowbanned players");
        counted(locale, forms, counts.shadowbanned)
    } else {
        locale.t("Nobody shadowbanned")
    };
    let notifications_hint = counts.notifications_hint(locale);
    let privacy_hint = locale.t(match counts.age_band.as_str() {
        "16_plus" => "Age range 16 or older",
        "13_15" => "Age range 13–15",
        _ => "Age range not confirmed",
    });
    let shown = display_name(&viewer.name, &viewer.email);
    Ok(ProfileSidebar {
        active,
        name: if shown.is_empty() {
            viewer.username.clone()
        } else {
            shown
        },
        email: viewer.email.clone(),
        avatar_url: if viewer.use_gravatar || viewer.avatar_url.is_empty() {
            gravatar(&viewer.email)
        } else {
            Some(viewer.avatar_url.clone())
        },
        personal_hint,
        parties_hint,
        parties_badge,
        safety_hint,
        notifications_hint,
        privacy_hint,
    })
}

/// The posted form as text. Laravel's middleware turns a blank field into null, so a field
/// of only spaces reads as empty here instead of failing the parse.
pub(crate) fn fields(request: &Request) -> laravel::Result<HashMap<String, String>> {
    let raw: HashMap<String, Option<String>> = request.parse()?;
    Ok(raw
        .into_iter()
        .map(|(key, value)| (key, value.unwrap_or_default()))
        .collect())
}
