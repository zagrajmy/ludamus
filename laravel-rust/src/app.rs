use laravel::Application;
use laravel::cookie::EncryptCookies;
use laravel::foundation::ApplicationBuilder;
use laravel::http::middleware::TrustHosts;
use laravel::inertia;

use crate::assets;
use crate::http::middleware::HandleInertiaRequests;
use crate::routes;

// Django's schema as the baseline, then this server's own tables (RELEASE.md, Data and schema
// ownership). `zagrajmy-rust migrate --force` runs them before a server starts.
laravel::db::migrations!(fn migrations = "database/migrations");

const DATA_UPLOAD_MAX_MEMORY_SIZE: usize = 5 * 1024 * 1024;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_config(|config, env| {
            crate::mail_url::configure(&mut config.mail, env);
            // NOTE: `session_files::tick` sweeps expired sessions; no request waits on it.
            config.session.lottery = laravel::lottery::Lottery::odds(0, 1);
        })
        .with_services(|app| {
            app.sessions().extend("file", async |container| {
                let config = container.config();
                Ok(crate::session_files::Visits::new(
                    config.app.base_path.join(&config.session.files),
                ))
            });
            app.mail().extend("file", async |_app, definition| {
                Ok(crate::mail_file::FileTransport {
                    directory: definition.settings::<crate::mail_url::MailDirectory>()?.0.clone(),
                })
            });
            app.mail().extend("email_url", async |_app, definition| {
                crate::mail_url::transport(&definition.settings::<crate::mail_url::EmailUrl>()?.0)
            });
        })
        .booted(|_app| async {
            crate::log_shipping::enable(!crate::deployment::settings().posthog_api_key.is_empty());
            crate::mail_url::refuse_unusable()
        })
        .with_logging(|logging, _| {
            logging.layer(crate::log_shipping::ShippingLayer);
        })
        .with_errors(|errors, _| {
            errors.report_all(crate::analytics::keep_fault);
            errors.respond(crate::http::middleware::mark_raised_not_found);
        })
        .with_migrations(migrations())
        .with_ticks(|ticks, config| schedule_ticks(ticks, crate::rollout::poll_interval(config)))
        .with_commands(|commands, _| crate::console::register(commands))
        .with_routing(|routing, _| {
            routing.web(routes::web::routes).health("/up");
        })
        .with_views(|views, _| {
            views.minijinja(assets::register);
        })
        .with_middleware(|middleware, config| {
            // NOTE: Django's `SECURE_PROXY_SSL_HEADER` believes `X-Forwarded-Proto` from whoever
            // sends it in production, where the only caller is the reverse proxy on the same host.
            let deployment = config.get::<crate::deployment::Deployment>();
            if deployment.is_some_and(|deployment| deployment.env == "production") {
                middleware.trust_proxies(["*"]);
                // Django's `USE_X_FORWARDED_HOST`: the proxy's `X-Forwarded-Host` is the host.
                middleware.prepend(crate::http::middleware::ForwardedHost);
            }
            // Django's `ALLOWED_HOSTS`: any other host gets a 400 before a handler runs.
            if let Some(deployment) = deployment {
                middleware.replace(TrustHosts::only(crate::deployment::trusted_hosts(deployment)));
            }
            // Django's `DATA_UPLOAD_MAX_MEMORY_SIZE` in production: a body over 5 MiB, files aside.
            middleware.append(laravel::http::middleware::LimitBody::bytes(DATA_UPLOAD_MAX_MEMORY_SIZE));
            // Django sets these cookies and reads them back unencrypted.
            middleware.replace(EncryptCookies::except([
                "sessionid",
                "django_language",
                "csrftoken",
                "ludamus.privacy",
                "rollout",
            ]));
            middleware.prepend(crate::http::middleware::NoNulCharacters);
            middleware.prepend(crate::http::middleware::ParleyBody);
            middleware.prepend(crate::http::middleware::DjangoCsrfCookie);
            middleware.prepend(crate::http::middleware::DjangoCsrfHeader);
            middleware.prepend(crate::http::middleware::ImmutableBuildAssets);
            middleware.prepend(crate::http::middleware::SecurityHeaders);
            middleware.prepend(crate::analytics::ReportFaults);
            // NOTE: outside everything but the event and the write task: a request for Django
            // meets none of this server's checks, and Django's faults are Django's to report.
            middleware.prepend(crate::rollout::FrontDoor);
            middleware.prepend(crate::wide_event::WideEvent);
            // NOTE: outermost, so the whole stack (the wide event included) outlives a departed client.
            middleware.prepend(crate::http::middleware::FinishWrites);
            middleware.web(|web| {
                web.prepend(crate::wide_event::NoteRoute);
                web.append(crate::http::middleware::KeepFlash);
                web.append(inertia::middleware(HandleInertiaRequests));
                // NOTE: outside the frame, whose own load of an unknown sphere fails.
                web.append(crate::http::middleware::UnknownSphere);
                web.append(crate::http::middleware::FramedNotFound);
                web.append(crate::analytics::BrowserPrivacy);
            });
        })
}

#[must_use]
pub fn create() -> Application {
    configure().create()
}

fn schedule_ticks(ticks: &mut laravel::task::Ticks, rollout_poll: laravel::time::SignedDuration) {
    // The job worker: every serving process claims due jobs (a commit that enqueues one
    // also wakes it at once); claims are atomic, so several processes are safe.
    ticks
        .every(laravel::time::SignedDuration::from_secs(1), crate::jobs::tick)
        .name("jobs")
        .immediately()
        .when(laravel::foundation::Host::is_server);
    // Django's `BatchLogRecordProcessor`: a batch a second, and what is left on shutdown.
    ticks
        .every(laravel::time::SignedDuration::from_secs(1), crate::log_shipping::tick)
        .name("log-shipping")
        .run_on_shutdown()
        .when(laravel::foundation::Host::is_server);
    ticks
        .every(rollout_poll, crate::rollout::tick)
        .name("rollout")
        .immediately()
        .when(laravel::foundation::Host::is_server);
    ticks
        .every(laravel::time::SignedDuration::from_mins(5), crate::session_files::tick)
        .name("session-files")
        .when(laravel::foundation::Host::is_server);
}
