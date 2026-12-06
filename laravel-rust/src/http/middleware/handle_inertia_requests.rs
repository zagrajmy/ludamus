use laravel::inertia::{self, Props, props};
use laravel::prelude::*;

pub(crate) struct HandleInertiaRequests;

impl inertia::Middleware for HandleInertiaRequests {
    #[expect(
        clippy::unused_async_trait_impl,
        reason = "the framework's `inertia::Middleware` trait declares `share` async"
    )]
    async fn share(&self, _request: &Request) -> laravel::Result<Props> {
        Ok(props! {})
    }

    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
