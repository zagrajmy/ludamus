//! Django's `sphere_setup_page` and `SphereProvisioningService`.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::forms::{TEXT_MAX_LENGTH, too_long};
use crate::http::panel::MANAGER_ROLE;
use crate::http::shell::{set_title, shell};
use crate::write;

const LABEL_LIMIT: usize = 63;
const DOMAIN_LIMIT: usize = 100;
const SITE_NAME_LIMIT: usize = 50;
const RESERVED: &[&str] = &[
    "admin", "api", "assets", "auth", "cdn", "docs", "mail", "mcp", "parley", "staging", "static", "support", "test",
    "www",
];

#[laravel::input]
struct SetupInput {
    name: Option<String>,
    subdomain: Option<String>,
}

#[derive(Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct SetupForm {
    root_domain: String,
    name: String,
    subdomain: String,
    name_error: Option<String>,
    subdomain_error: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
enum SphereSetupState {
    Form(SetupForm),
    Lost,
    Ready { destination: String },
}

enum Provision {
    Unclaimed,
    Lost,
    Managed(String),
}

async fn provisioned(user_id: i64) -> laravel::Result<Provision> {
    let row: Option<(String, bool)> = db::query!(
        "SELECT site.domain, EXISTS(SELECT 1 FROM sphere_managers m WHERE m.sphere_id = s.id
             AND m.user_id = {user_id} AND m.role = {MANAGER_ROLE}) AS can_manage
         FROM sphere s JOIN django_site site ON site.id = s.site_id WHERE s.provisioned_by_id = {user_id}"
    )
    .select_one_as()
    .await?;
    Ok(match row {
        None => Provision::Unclaimed,
        Some((_, false)) => Provision::Lost,
        Some((domain, true)) => Provision::Managed(domain),
    })
}

fn available_label(label: &str) -> bool {
    (1..=LABEL_LIMIT).contains(&label.len())
        && !label.starts_with('-')
        && !label.ends_with('-')
        && !label.starts_with("xn--")
        && !RESERVED.contains(&label)
        && label
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

async fn create(user_id: i64, name: &str, domain: String) -> laravel::Result<Provision> {
    let site_name: String = name.chars().take(SITE_NAME_LIMIT).collect();
    // NOTE: existing sites may use mixed case; concurrent setup requests always write lowercase labels.
    let Some(site_id) = db::query!(
        "INSERT INTO django_site (name, domain)
         SELECT {site_name}, {domain} WHERE NOT EXISTS (SELECT 1 FROM django_site WHERE LOWER(domain) = LOWER({domain}))
         ON CONFLICT (domain) DO NOTHING RETURNING id"
    )
    .insert_returning_id()
    .await?
    else {
        return Ok(Provision::Unclaimed);
    };
    let sphere_id = db::query!(
        "INSERT INTO sphere (name, site_id, provisioned_by_id, visibility, logo, logo_original_name,
             allow_facilitator_session_edit, require_session_space, encounters_policy, event_cover_buttons_at_bottom,
             parley_enabled, parley_organizers_enabled, parley_events_enabled)
         VALUES ({name}, {site_id}, {user_id}, 'unlisted', '', '', TRUE, FALSE, 'none', FALSE, TRUE, TRUE, FALSE)
         RETURNING id"
    )
    .insert_returning_id()
    .await?
    .or_abort(500)?;
    db::query!(
        "INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES ({sphere_id}, {user_id}, {MANAGER_ROLE})"
    )
    .insert()
    .await?;
    Ok(Provision::Managed(domain))
}

async fn provision(user_id: i64, form: &SetupForm) -> laravel::Result<Provision> {
    write::transaction(async |_| {
        if !write::lock_row("user", user_id).await? {
            return Err(laravel::abort(404));
        }
        let current = provisioned(user_id).await?;
        if !matches!(current, Provision::Unclaimed) {
            return Ok(current);
        }
        let domain = format!("{}.{}", form.subdomain, form.root_domain);
        if !available_label(&form.subdomain) || domain.chars().count() > DOMAIN_LIMIT {
            return Ok(Provision::Unclaimed);
        }
        create(user_id, &form.name, domain).await
    })
    .await
}

fn field_error(locale: Locale, value: &str, limit: usize) -> Option<String> {
    if value.is_empty() {
        return Some(locale.t("This field is required."));
    }
    let length = value.chars().count();
    (length > limit).then(|| too_long(locale, limit, length))
}

impl SetupForm {
    fn bind(&mut self, input: SetupInput, locale: Locale) {
        input.name.unwrap_or_default().trim().clone_into(&mut self.name);
        input
            .subdomain
            .unwrap_or_default()
            .trim()
            .clone_into(&mut self.subdomain);
        self.name_error = field_error(locale, &self.name, TEXT_MAX_LENGTH);
        self.subdomain_error = field_error(locale, &self.subdomain, LABEL_LIMIT);
    }
}

async fn page(context: &Context, setup: SphereSetupState) -> laravel::Result<Response> {
    let title = if matches!(setup, SphereSetupState::Ready { .. }) {
        "Continue"
    } else {
        "Set up your sphere"
    };
    set_title(context, &context.locale.t(title), true);
    let shell = shell(context).await?;
    Ok(inertia::render("SphereSetup", props! { shell, setup }).into_response())
}

async fn setup(request: &Request) -> laravel::Result<Response> {
    let context = Context::load(request).await?;
    if !context.is_root_sphere() {
        return Err(laravel::abort(404));
    }
    let Some(user_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(Redirect::to("/crowd/login-required/?next=/organize/setup/").into_response());
    };
    let mut form = SetupForm {
        root_domain: context.root_sphere.domain.clone(),
        ..SetupForm::default()
    };
    let submitted = request.method().as_str() == "POST";
    if submitted {
        form.bind(request.parse()?, context.locale);
    }
    let valid = submitted && form.name_error.is_none() && form.subdomain_error.is_none();
    let result = if valid {
        provision(user_id, &form).await?
    } else {
        provisioned(user_id).await?
    };
    match result {
        Provision::Lost => page(&context, SphereSetupState::Lost).await,
        Provision::Unclaimed => {
            if valid {
                form.subdomain_error = Some(context.locale.t("Choose a different subdomain."));
            }
            page(&context, SphereSetupState::Form(form)).await
        }
        Provision::Managed(domain) => {
            if valid {
                crate::note!(user_id, %domain, "organizer sphere setup submitted");
            }
            let destination = format!("{}://{domain}/panel/events/new/", context.scheme);
            if !submitted || request.header("x-inertia") == Some("true") {
                return Ok(inertia::location(destination)?.into_response());
            }
            // NOTE: CSP `form-action 'self'` can block a cross-host redirect after a native POST.
            let refresh = format!("0;url={destination}").parse()?;
            let mut response = page(&context, SphereSetupState::Ready { destination }).await?;
            response.headers_mut().insert("refresh", refresh);
            Ok(response)
        }
    }
}

pub(crate) async fn handle(request: Request) -> laravel::Result<Response> {
    let mut response = setup(&request).await?;
    response.headers_mut().insert(
        "cache-control",
        "max-age=0, no-cache, no-store, must-revalidate, private".parse()?,
    );
    Ok(response)
}
