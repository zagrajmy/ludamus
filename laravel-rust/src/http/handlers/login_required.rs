//! Django's `auth_pages`: the address of `login_required_page`, kept for old links; and
//! `auth_error_page`, where the Auth0 tenant's error page setting sends a failed login.

use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::auth0::login_url;
use crate::http::shell::{set_title, shell};

#[laravel::query]
pub(crate) struct LoginQuery {
    next: Option<String>,
}

/// Django's page of this address asks for one more click; here an old link signs in at once.
pub(crate) async fn show(Query(query): Query<LoginQuery>) -> laravel::Result<Response> {
    Ok(Redirect::to(login_url(query.next.as_deref().unwrap_or("/"))).into_response())
}

#[laravel::query]
pub(crate) struct AuthErrorQuery {
    error: Option<String>,
    tracking: Option<String>,
}

/// Django's `_vetted_token`: Auth0 sends short machine tokens; anything else on these
/// attacker-suppliable parameters is dropped rather than rendered or logged.
fn vetted_token(value: Option<&str>) -> String {
    value
        .filter(|value| {
            (1..=64).contains(&value.len())
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        })
        .unwrap_or_default()
        .to_owned()
}

/// Django's `auth_error_page`: the path stays `/auth-error/` because the Auth0 tenant's
/// error page setting points there.
pub(crate) async fn auth_error(Query(query): Query<AuthErrorQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let tracking = vetted_token(query.tracking.as_deref());
    if query.tracking.is_some() || query.error.is_some() {
        let error_code = vetted_token(query.error.as_deref());
        tracing::warn!(
            error = if error_code.is_empty() {
                "-"
            } else {
                error_code.as_str()
            },
            tracking = if tracking.is_empty() { "-" } else { tracking.as_str() },
            "Auth0 error redirect"
        );
    }
    set_title(&context, &context.locale.t("Login failed"), true);
    let shell = shell(&context).await?;
    let login = login_url("/");
    Ok(inertia::render("AuthError", props! { shell, login, tracking }).into_response())
}
