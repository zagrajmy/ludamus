//! `/rollout/`: where a maintainer chooses the backend for themselves on the host they are on, to
//! look at a sphere on this server before it is turned on, and to step back. This server always
//! answers the page, so it is reachable on a host Django serves.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use super::{Backend, Reason, cookie};
use crate::http::context::Context;
use crate::http::shell::{set_title, shell};

/// What the page shows: who would answer a page on this host for this person, and why.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct RolloutChoice {
    host: String,
    #[ts(type = "\"rust\" | \"django\"")]
    backend: &'static str,
    #[ts(type = "\"force\" | \"cookie\" | \"flag\" | \"default\" | \"route\"")]
    reason: &'static str,
    // Whether a choice made here would change anything: not while one backend is forced.
    choosable: bool,
}

#[laravel::input]
pub(crate) struct ChoiceInput {
    backend: Option<String>,
}

/// The signed-in maintainer's id: staff and superusers; everyone else gets a 404.
async fn maintainer(context: &Context) -> laravel::Result<Result<i64, Response>> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(Err(Redirect::to(format!(
            "/crowd/login-required/?next={}",
            context.path
        ))
        .into_response()));
    };
    let user_id = viewer.id;
    let allowed = db::query!(
        "SELECT COUNT(*) FROM \"user\"
          WHERE id = {user_id} AND is_active = TRUE AND (is_staff = TRUE OR is_superuser = TRUE)"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or_default();
    if allowed == 0 {
        return Err(laravel::abort(404));
    }
    Ok(Ok(user_id))
}

/// The page: which backend this host's pages come from for this person.
pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Err(answer) = maintainer(&context).await? {
        return Ok(answer);
    }
    // NOTE: `/rollout/` itself is always this server's; the page reports what any other page gets.
    let page = Request::from_http(
        laravel::axum::http::Request::builder()
            .uri("/")
            .body(laravel::axum::body::Body::empty())
            .map(|mut probe| {
                *probe.headers_mut() = request.headers().clone();
                probe
            })
            .map_err(|error| laravel::Error::msg(format!("the probe request could not be built: {error}")))?,
    );
    let verdict = super::verdict(&page).await.or_abort(404)?;
    let choice = RolloutChoice {
        host: verdict.host,
        backend: verdict.decision.backend.name(),
        reason: verdict.decision.reason.name(),
        choosable: verdict.decision.reason != Reason::Force,
    };
    set_title(&context, "Rollout", true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Rollout", props! { shell, choice }).into_response())
}

/// Sets the maintainer's cookie on this host (`rust`, `django`), or clears it (anything else).
pub(crate) async fn choose(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match maintainer(&context).await? {
        Ok(user_id) => user_id,
        Err(answer) => return Ok(answer),
    };
    let input: ChoiceInput = request.parse()?;
    let chosen = input.backend.as_deref().and_then(Backend::named);
    let secret = laravel::config()
        .section::<crate::django_session::Django>()
        .secret_key
        .clone();
    let now = context.now.as_second();
    let (value, max_age) = chosen.map_or_else(
        || (String::new(), 0),
        |backend| (cookie::signed(backend, &secret, now), cookie::MAX_AGE),
    );
    let line = crate::django_cookie::header(
        cookie::NAME,
        &value,
        &crate::django_cookie::Attributes {
            domain: None,
            max_age: Some(max_age),
            now,
            http_only: true,
            secure: crate::django_cookie::secure(),
        },
    );
    crate::note!(
        user_id,
        sphere_id = context.sphere.id,
        chosen = chosen.map_or("flag", Backend::name),
        "rollout backend chosen"
    );
    let mut response = Redirect::to("/rollout/").into_response();
    if let Ok(line) = line.parse() {
        response.headers_mut().append("set-cookie", line);
    }
    Ok(response)
}
