//! Django's `web:brand`, a `TemplateView` of `brand.html`: the logo sheet the footer links.

use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::shell::{set_title, shell};

pub(crate) async fn show(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    let shell = shell(&context).await?;
    set_title(&context, &context.locale.t("Logo & Brand Guidelines"), true);
    Ok(inertia::render("Brand", props! { shell }))
}
