mod analytics;
mod app;
mod assets;
mod dates;
mod django_session;
mod enrollment;
mod http;
mod i18n;
mod mail_file;
mod markdown;
mod printing;
mod propose_form;
mod timetable;
mod uploads;
mod routes {
    pub(crate) mod web;
}

pub use app::{configure, create};
