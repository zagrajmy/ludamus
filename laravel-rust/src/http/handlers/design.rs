//! Django's `DesignPageView`, the Tessera preview at `/design/`: the components drawn with
//! made-up data, so their worst cases can be looked at without an event that has them.

use laravel::head::{self, Head};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::shell::shell;

pub(crate) async fn show(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    let shell = shell(&context).await?;
    head::merge(Head::new().exact_title("Tessera".to_owned()));
    Ok(inertia::render("Design", props! { shell }))
}
