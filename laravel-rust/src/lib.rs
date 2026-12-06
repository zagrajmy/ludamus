mod app;
pub mod assets;
pub mod django_session;
pub mod dates;
pub mod enrollment;
pub mod http;
pub mod markdown;
pub mod i18n;
pub mod mail_file;
pub mod propose_form;
pub mod routes {
    pub mod web;
}

pub use app::{configure, create};
