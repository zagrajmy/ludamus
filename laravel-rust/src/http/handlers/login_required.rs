//! Django's `login_required_page` (`LOGIN_URL`): where the handlers that need a signed-in
//! person send a visitor, with the page they asked for in `next`.

use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::shell::{encode_next, set_title, shell};

#[laravel::query]
pub(crate) struct LoginQuery {
    next: Option<String>,
}

pub(crate) async fn show(Query(query): Query<LoginQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    set_title(&context, &context.locale.t("Login Required"), true);
    let shell = shell(&context).await?;
    // Django's `login_button.html`: `next`, or this page's own address when there is none.
    let next = query
        .next
        .filter(|next| !next.is_empty())
        .unwrap_or_else(|| context.absolute_url());
    let login = format!("/crowd/auth0/do/login?next={}", encode_next(&next));
    Ok(inertia::render("LoginRequired", props! { shell, login }).into_response())
}
