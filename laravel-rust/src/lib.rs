mod accounts;
mod admin;
mod analytics;
mod app;
mod assets;
mod auth0;
mod console;
mod cover_design;
mod dates;
mod deployment;
mod django_session;
mod encounter_mail;
mod enrollment;
mod http;
mod i18n;
mod id_token;
pub mod jobs;
mod mail_file;
pub mod mail_url;
mod maildiff;
mod markdown;
mod mcp;
mod moderation_mail;
mod ods;
pub mod parley_owned;
pub mod parley_push;
mod printing;
mod propose_form;
mod shadowban_notice;
mod stamp;
mod tickets;
mod timetable;
mod uploads;
pub mod write;
mod routes {
    pub(crate) mod web;
}

pub use app::{configure, create};
