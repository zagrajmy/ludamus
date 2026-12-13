use laravel::Application;
use laravel::cookie::EncryptCookies;
use laravel::foundation::ApplicationBuilder;
use laravel::inertia;

use crate::assets;
use crate::http::middleware::HandleInertiaRequests;
use crate::routes;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_config(|config, _| {
            config
                .mail
                .add_mailer("file", laravel::config::mail::MailerConfig::custom("file"));
        })
        .with_services(|app| {
            app.mail().extend("file", async |_app, _definition| {
                let directory = std::env::var("MAIL_FILE_DIR").unwrap_or_else(|_| "storage/mail".to_owned());
                Ok(crate::mail_file::FileTransport {
                    directory: directory.into(),
                })
            });
        })
        .with_routing(|routing, _| {
            routing.web(routes::web::routes).health("/up");
        })
        .with_views(|views, _| {
            views.minijinja(assets::register);
        })
        .with_middleware(|middleware, _| {
            // Django sets these cookies and reads them back unencrypted.
            middleware.replace(EncryptCookies::except([
                "sessionid",
                "django_language",
                "csrftoken",
                "ludamus.privacy",
            ]));
            middleware.prepend(crate::http::middleware::DjangoCsrfHeader);
            middleware.prepend(crate::http::middleware::ImmutableBuildAssets);
            middleware.web(|web| {
                web.append(inertia::middleware(HandleInertiaRequests));
                web.append(crate::analytics::BrowserPrivacy);
            });
        })
}

#[must_use]
pub fn create() -> Application {
    configure().create()
}
