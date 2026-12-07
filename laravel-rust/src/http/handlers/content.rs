//! Django's `content_page`: the privacy policy and the terms, rendered from the Markdown
//! files Django keeps in `src/ludamus/content`, read per request as Django reads them.

use std::path::PathBuf;

use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::shell::{set_title, shell};

const STAFF_EMAIL: &str = "staff@zagrajmy.net";
/// Slug to page title: the allowlist that keeps a request from naming any other file.
const PAGES: [(&str, &str); 2] = [
    ("privacy-policy", "Privacy Policy"),
    ("terms-of-service", "Terms of Service"),
];

fn content_dir() -> PathBuf {
    std::env::var_os("CONTENT_DIR").map_or_else(|| PathBuf::from("../src/ludamus/content"), PathBuf::from)
}

async fn page(request: &Request, slug: &str) -> laravel::Result<Response> {
    let (_, title) = PAGES
        .iter()
        .find(|(known, _)| *known == slug)
        .ok_or_else(|| laravel::abort(404))?;
    let path = content_dir().join(format!("{slug}.md"));
    let text = std::fs::read_to_string(&path).map_err(|error| {
        tracing::error!(%error, path = %path.display(), "content page unreadable");
        laravel::abort(500)
    })?;
    let document = crate::markdown::to_html(&text.replace("$staff_email", STAFF_EMAIL));
    let context = Context::load(request).await?;
    set_title(&context, &context.locale.t(title), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Content", props! { shell, document }).into_response())
}

pub(crate) async fn privacy(request: Request) -> laravel::Result<Response> {
    page(&request, "privacy-policy").await
}

pub(crate) async fn terms(request: Request) -> laravel::Result<Response> {
    page(&request, "terms-of-service").await
}

/// The documents were flatpages under `/page/` (doubled slash included), a URL still in
/// sent mail and on the sign-in consent screen.
pub(crate) async fn legacy(Params(slug): Params<String>) -> laravel::Result<Response> {
    if !PAGES.iter().any(|(known, _)| *known == slug) {
        return Err(laravel::abort(404));
    }
    Ok(Redirect::to(format!("/{slug}/")).permanent().into_response())
}
