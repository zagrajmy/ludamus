use laravel::inertia::{self, Props, RootPage, props};
use laravel::prelude::*;
use laravel::view::Html;
use serde_json::{Map, Value, json};

pub(crate) struct HandleInertiaRequests;

impl inertia::Middleware for HandleInertiaRequests {
    #[expect(
        clippy::unused_async_trait_impl,
        reason = "the framework's `inertia::Middleware` trait declares `share` async"
    )]
    /// The session's CSRF token, which the panel's forms carry as Django's
    /// `csrfmiddlewaretoken` field for scripts that send it back as `X-CSRFToken`. A route that
    /// starts no session (the health check, the MCP endpoints) renders no page and has no token.
    /// The language goes along for the error page, which has no shell to read it from.
    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        if request.extension::<Session>().is_none() {
            return Ok(props! {});
        }
        let csrf_token = laravel::session::csrf_token()?;
        let locale = crate::http::context::request_locale(request);
        Ok(props! { csrfToken => csrf_token, locale => locale })
    }

    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }

    /// The framework's root view with `page` cut to what `app.html` reads (the component, the
    /// shell's locale and analytics configuration, and whether no one is signed in). The default
    /// copies every prop into the template's data, which on the dense event page is a few hundred
    /// kilobytes walked twice per first visit.
    fn root_view(&self, page: &RootPage<'_>) -> laravel::Result<Html> {
        let object = page.page();
        let shell = object.props.get("shell");
        let locale = shell
            .and_then(|shell| shell.get("locale"))
            .or_else(|| object.props.get("locale"))
            .cloned()
            .unwrap_or(Value::Null);
        let posthog = shell
            .and_then(|shell| shell.get("posthog"))
            .cloned()
            .unwrap_or(Value::Null);
        // A page without a shell does not say who is signed in.
        let signed_out = shell.and_then(|shell| shell.get("viewer")).is_some_and(Value::is_null);
        let mut data: Map<String, Value> = page.view_data().clone();
        data.insert(
            "page".to_owned(),
            json!({ "component": object.component, "props": { "shell": { "locale": locale, "posthog": posthog, "signedOut": signed_out } } }),
        );
        data.insert(
            "favicon".to_owned(),
            json!(crate::deployment::favicon(&crate::deployment::settings())),
        );
        view("app", data)
            .with_html("inertia", page.body())
            .with_html("inertia_head", page.head())
            .render()
    }
}
