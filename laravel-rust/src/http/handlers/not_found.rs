//! Django's `404_dynamic.html` for an address no route answers: the missing-page copy inside
//! the navbar and the footer. A 404 a handler raises is drawn by the framework's error page,
//! which has no request to load the navbar from.

use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde_json::json;

use crate::http::context::Context;
use crate::http::shell::{set_title, shell};

pub(crate) async fn page(context: &Context) -> laravel::Result<Response> {
    let name = format!("{} • 404", context.locale.t("Page Not Found"));
    set_title(context, &name, true);
    let shell = shell(context).await?;
    let error = json!({ "status": 404, "message": "Not Found" });
    let mut response = inertia::render("Error", props! { shell, error }).into_response();
    *response.status_mut() = StatusCode::NOT_FOUND;
    Ok(response)
}
