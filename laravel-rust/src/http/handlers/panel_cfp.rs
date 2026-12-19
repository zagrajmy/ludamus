//! The panel's session-configuration list (Django's `CFPPageView`): the event's proposal
//! categories with their accepted counts and submission windows, and the delete action,
//! which refuses a category that still holds proposals.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_category_config as category_config;
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
struct CategoryRow {
    name: String,
    slug: String,
    start_time: Option<Stamp>,
    end_time: Option<Stamp>,
    proposals: i64,
    accepted: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "CfpCategory")]
struct Category {
    name: String,
    slug: String,
    accepted: i64,
    proposals: i64,
    #[ts(type = "\"muted\" | \"upcoming\" | \"active\"")]
    status: &'static str,
    status_label: String,
    window: Option<String>,
    undeletable: Option<String>,
}

/// Django's `cfp_status`: the submission window's state now.
fn status(start: Option<&str>, end: Option<&str>, now: &Stamp) -> (&'static str, &'static str) {
    match (start, end) {
        (None, None) => ("muted", "Not set"),
        (_, Some(end)) if now > end => ("muted", "Closed"),
        (Some(start), _) if now < start => ("upcoming", "Upcoming"),
        _ => ("active", "Active"),
    }
}

/// Django's `date:"d M H:i"`, in the event's zone; a missing end reads as a dash.
fn window_end(panel: &Panel, stored: Option<&str>) -> String {
    stored.and_then(|at| panel.context.local(at)).map_or_else(
        || "—".to_owned(),
        |at| crate::dates::render(panel.context.locale, &at, "d M H:i"),
    )
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let rows: Vec<CategoryRow> = db::query!(
        "SELECT c.name AS name, c.slug AS slug, c.start_time AS start_time, c.end_time AS end_time,
                (SELECT COUNT(*) FROM session s WHERE s.category_id = c.id AND s.deleted_at IS NULL) AS proposals,
                (SELECT COUNT(*) FROM session s WHERE s.category_id = c.id AND s.deleted_at IS NULL
                   AND s.status != 'pending') AS accepted
         FROM proposal_category c WHERE c.event_id = {event_id} ORDER BY c.name, c.id"
    )
    .select_as()
    .await?;
    let now = panel.context.now_stored();
    let has_proposals = panel.t("Has proposals");
    let categories: Vec<Category> = rows
        .into_iter()
        .map(|row| {
            let (start, end) = (row.start_time.as_deref(), row.end_time.as_deref());
            let (state, label) = status(start, end, &now);
            let window = (start.is_some() || end.is_some())
                .then(|| format!("{} – {}", window_end(&panel, start), window_end(&panel, end)));
            Category {
                status: state,
                status_label: panel.t(label),
                window,
                undeletable: (row.proposals > 0).then(|| has_proposals.clone()),
                name: row.name,
                slug: row.slug,
                accepted: row.accepted,
                proposals: row.proposals,
            }
        })
        .collect();
    panel.set_title("Session configuration");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Cfp", props! { shell, chrome, categories }).into_response())
}

/// Django's `CFPDeleteActionView`: the category the event owns, if nothing was proposed in it.
pub(crate) async fn destroy(
    Params((slug, category_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let back = panel.url("cfp/");
    let outcome = write::transaction(async |tx| {
        let found = db::query!(
            tx,
            "SELECT id FROM proposal_category WHERE event_id = {event_id} AND slug = {category_slug}"
        )
        .scalar::<i64>()
        .await?;
        let Some(category_id) = found else {
            return Ok(None);
        };
        let proposals = db::query!(
            tx,
            "SELECT COUNT(*) FROM session WHERE category_id = {category_id} AND deleted_at IS NULL"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if proposals > 0 {
            return Ok(Some(false));
        }
        // NOTE: Django's cascade: the category's field and time-slot requirements go with it,
        // and so do its sessions in the bin, which the count above leaves out.
        Ok(Some(matches!(
            crate::cascade::delete("proposal_category", category_id).await?,
            crate::cascade::Deletion::Deleted(..)
        )))
    })
    .await?;
    let (kind, message) = match outcome {
        None => ("error", "Category not found."),
        Some(false) => ("error", "Cannot delete category with existing proposals."),
        Some(true) => ("success", "Category deleted successfully."),
    };
    crate::note!(event_id, category = %category_slug, user_id = panel.user_id, ?outcome, "category delete");
    inertia::flash(kind, panel.t(message))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's `ProposalCategory.offer_claim_window` default, 24 hours, as its microseconds.
const DEFAULT_CLAIM_WINDOW: crate::dialect::DjangoDuration = crate::dialect::DjangoDuration(86_400_000_000);
const NAME_MAX_LENGTH: usize = 255;

/// Django's `CFPCreatePageView` (GET): a category takes a name, the rest is configured after.
pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    panel.set_title("New Category");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/CfpCreate", props! { shell, chrome }).into_response())
}

fn clean_name(panel: &Panel, errors: &mut InvalidInput, value: Option<&str>) -> String {
    let name = value.unwrap_or_default().trim().to_owned();
    if name.is_empty() {
        errors.add("name", panel.t("Category name is required."));
    } else if name.chars().count() > NAME_MAX_LENGTH {
        errors.add("name", panel.t("Category name is too long (max 255 characters)."));
    }
    name
}

#[laravel::input]
pub(crate) struct CreateInput {
    name: Option<String>,
    action: Option<String>,
}

/// Django's `ProposalCategoryRepository.create`: a category with the model's defaults and a
/// slug free in the event. Its id and slug.
pub(crate) async fn create_category(event_id: i64, name: &str) -> laravel::Result<(i64, String)> {
    let category_slug =
        crate::http::handlers::propose::unique_slug(event_id, name, "proposal_category", "category").await?;
    let id = db::query!(
        "INSERT INTO proposal_category (name, slug, start_time, end_time, max_participants_limit,
             min_participants_limit, event_id, durations, description, offer_claim_window,
             promotion_mode, asks_availability)
         VALUES ({name}, {category_slug}, NULL, NULL, 0, 0, {event_id}, '[]', '', CAST({DEFAULT_CLAIM_WINDOW} AS INTERVAL),
             'auto', FALSE)
         RETURNING id"
    )
    .insert_returning_id()
    .await?
    .unwrap_or_default();
    Ok((id, category_slug))
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: CreateInput = request.parse()?;
    let mut errors = InvalidInput::new();
    let name = clean_name(&panel, &mut errors, input.name.as_deref());
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let event_id = panel.event.id;
    let (_, category_slug) = create_category(event_id, &name).await?;
    crate::note!(event_id, category = %category_slug, user_id = panel.user_id, "category created");
    inertia::flash("success", panel.t("Category created successfully."))?;
    let target = if input.action.as_deref() == Some("create_and_configure") {
        panel.url(&format!("cfp/{category_slug}/"))
    } else {
        panel.url("cfp/")
    };
    Ok(Redirect::to(target).into_response())
}

#[derive(db::FromRow)]
struct SettingsRow {
    name: String,
    description: String,
    start_time: Option<Stamp>,
    end_time: Option<Stamp>,
    min_participants_limit: i64,
    max_participants_limit: i64,
    asks_availability: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "CfpCategorySettings")]
struct CategorySettings {
    slug: String,
    name: String,
    description: String,
    start_time: String,
    end_time: String,
    min_participants_limit: i64,
    max_participants_limit: i64,
    asks_availability: bool,
}

/// Django's `ProposalCategorySettingsPageView` (GET): the category's details, waiting-list
/// mode, durations and session fields.
pub(crate) async fn edit(
    Params((slug, category_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let row: Option<SettingsRow> = db::query!(
        "SELECT name, description, start_time, end_time, min_participants_limit, max_participants_limit,
                asks_availability
         FROM proposal_category WHERE event_id = {event_id} AND slug = {category_slug}"
    )
    .select_one_as()
    .await?;
    let Some(row) = row else {
        inertia::flash("error", panel.t("Category not found."))?;
        return Ok(Redirect::to(panel.url("cfp/")).into_response());
    };
    let local = |stored: Option<&str>| stored.map_or_default(|at| panel.context.local_input(at));
    let category = CategorySettings {
        start_time: local(row.start_time.as_deref()),
        end_time: local(row.end_time.as_deref()),
        slug: category_slug,
        name: row.name,
        description: row.description,
        min_participants_limit: row.min_participants_limit,
        max_participants_limit: row.max_participants_limit,
        asks_availability: row.asks_availability,
    };
    let config = category_config::load(event_id, &category.slug)
        .await?
        .ok_or_else(|| laravel::abort(404))?;
    panel.set_title("Configure Category");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/CfpEdit", props! { shell, chrome, category, config }).into_response())
}

#[laravel::input]
pub(crate) struct EditInput {
    name: Option<String>,
    description: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
    min_participants_limit: Option<String>,
    max_participants_limit: Option<String>,
    asks_availability: Option<String>,
}

pub(crate) fn limit(panel: &Panel, errors: &mut InvalidInput, field: &str, value: Option<&str>) -> i64 {
    let raw = value.unwrap_or_default().trim();
    if raw.is_empty() {
        return 0;
    }
    match raw.parse::<i64>() {
        Ok(number) if number >= 0 => number,
        Ok(_) => {
            let message = panel
                .t("Ensure this value is greater than or equal to %(limit_value)s.")
                .replace("%(limit_value)s", "0");
            errors.add(field, message);
            0
        }
        Err(_) => {
            errors.add(field, panel.t("Enter a whole number."));
            0
        }
    }
}

fn window_time(panel: &Panel, errors: &mut InvalidInput, field: &str, value: Option<&str>) -> Option<Stamp> {
    let raw = value.unwrap_or_default().trim();
    if raw.is_empty() {
        return None;
    }
    let stored = panel.context.stored_from_input(raw);
    if stored.is_none() {
        errors.add(field, panel.t("Enter a valid date/time."));
    }
    stored
}

pub(crate) async fn update(
    Params((slug, category_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: EditInput = request.parse()?;
    let mut errors = InvalidInput::new();
    let name = clean_name(&panel, &mut errors, input.name.as_deref());
    let start_time = window_time(&panel, &mut errors, "start_time", input.start_time.as_deref());
    let end_time = window_time(&panel, &mut errors, "end_time", input.end_time.as_deref());
    let min = limit(
        &panel,
        &mut errors,
        "min_participants_limit",
        input.min_participants_limit.as_deref(),
    );
    let max = limit(
        &panel,
        &mut errors,
        "max_participants_limit",
        input.max_participants_limit.as_deref(),
    );
    if max > 0 && min > max {
        errors.add(
            "min_participants_limit",
            panel.t("Minimum participants limit cannot exceed maximum."),
        );
    }
    let config = category_config::clean(&panel, &request, &mut errors).await?;
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let description = input.description.unwrap_or_default();
    let asks = matches!(input.asks_availability.as_deref(), Some("on" | "1" | "true"));
    let event_id = panel.event.id;
    let category_id =
        db::query!("SELECT id FROM proposal_category WHERE event_id = {event_id} AND slug = {category_slug}")
            .scalar::<i64>()
            .await?;
    let Some(category_id) = category_id else {
        inertia::flash("error", panel.t("Category not found."))?;
        return Ok(Redirect::to(panel.url("cfp/")).into_response());
    };
    write::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE proposal_category SET name = {name}, description = {description},
                 start_time = {start_time}, end_time = {end_time}, min_participants_limit = {min},
                 max_participants_limit = {max}, asks_availability = {asks}
             WHERE id = {category_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        category_config::save(tx, category_id, &config).await
    })
    .await?;
    crate::note!(event_id, category = %category_slug, user_id = panel.user_id, "category updated");
    inertia::flash("success", panel.t("Category updated successfully."))?;
    Ok(Redirect::to(panel.url("cfp/")).into_response())
}
