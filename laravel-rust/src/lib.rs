mod app;
pub mod django_session;
pub mod http;
pub mod i18n;
pub mod routes {
    pub mod web;
}

pub use app::{configure, create};
