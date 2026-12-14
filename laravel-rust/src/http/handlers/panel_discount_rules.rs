//! The event settings' Discounts tab (Django's `EventDiscountSettingsPageView` and the rule
//! create, edit and delete views): the tiers the agenda sync gives program creators, first match
//! by order. Every rule id the request names is scoped to the event.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::discount_sync::{Rule, rules};
use crate::http::panel::{Choice, Panel, panel};

/// Django's `DISCOUNT_METHOD_LABELS`.
const METHODS: [(&str, &str); 2] = [("started_hours", "Started hours"), ("session_count", "Program points")];

/// One rule as the tab lists it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct DiscountRuleRow {
    id: i64,
    order: i64,
    condition: String,
    percent: String,
}

/// The rule form, as stored or as typed.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct DiscountRuleForm {
    id: Option<i64>,
    method: String,
    quantity: String,
    percent: String,
    order: String,
}

fn method_label(panel: &Panel, method: &str) -> String {
    METHODS
        .iter()
        .find(|(value, _)| *value == method)
        .map_or_else(|| method.to_owned(), |(_, label)| panel.t(label))
}

/// Django's `floatformat`: whole numbers without places, the rest with one.
fn percent_label(percent: f64) -> String {
    if percent.fract() == 0.0 {
        format!("{percent:.0}")
    } else {
        format!("{percent:.1}")
    }
}

fn settings_url(panel: &Panel) -> String {
    panel.url("settings/discounts/")
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Discount rule not found."))?;
    Ok(Redirect::to(settings_url(panel)).into_response())
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let listed: Vec<DiscountRuleRow> = rules(panel.event.id)
        .await?
        .into_iter()
        .map(|rule| DiscountRuleRow {
            condition: panel
                .t("%(measure)s: at least %(quantity)s")
                .replace("%(measure)s", &method_label(&panel, &rule.method))
                .replace("%(quantity)s", &rule.quantity.to_string()),
            percent: percent_label(rule.percent),
            id: rule.id,
            order: rule.order,
        })
        .collect();
    panel.set_title("Discount rules");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/DiscountRules", props! { shell, chrome, rules => listed }).into_response())
}

async fn render_form(panel: &Panel, form: DiscountRuleForm) -> laravel::Result<Response> {
    panel.set_title(if form.id.is_some() {
        "Edit discount rule"
    } else {
        "Add discount rule"
    });
    let methods: Vec<Choice> = METHODS
        .iter()
        .map(|(value, label)| Choice {
            value: (*value).to_owned(),
            label: panel.t(label),
        })
        .collect();
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/DiscountRuleForm", props! { shell, chrome, form, methods }).into_response())
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let form = DiscountRuleForm {
        id: None,
        method: "started_hours".to_owned(),
        quantity: "1".to_owned(),
        percent: String::new(),
        order: "0".to_owned(),
    };
    render_form(&panel, form).await
}

async fn read(event_id: i64, rule_id: i64) -> laravel::Result<Option<Rule>> {
    db::query!(
        "SELECT id, method, quantity, CAST(percent AS REAL) AS percent, \"order\" AS \"order\"
           FROM discount_rule WHERE id = {rule_id} AND event_id = {event_id}"
    )
    .select_one_as()
    .await
}

pub(crate) async fn edit(
    Params((slug, rule_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(rule) = read(panel.event.id, rule_id).await? else {
        return not_found(&panel);
    };
    let form = DiscountRuleForm {
        id: Some(rule.id),
        method: rule.method,
        quantity: rule.quantity.to_string(),
        percent: percent_label(rule.percent),
        order: rule.order.to_string(),
    };
    render_form(&panel, form).await
}

#[laravel::input]
pub(crate) struct RuleInput {
    method: Option<String>,
    quantity: Option<String>,
    percent: Option<String>,
    order: Option<String>,
}

struct Cleaned {
    method: String,
    quantity: i64,
    percent: i64,
    order: i64,
}

/// Django's `IntegerField` with bounds.
fn whole(
    panel: &Panel,
    (name, raw): (&str, Option<&String>),
    (min, max): (i64, Option<i64>),
    errors: &mut InvalidInput,
) -> i64 {
    let raw = raw.map_or_default(|raw| raw.trim());
    if raw.is_empty() {
        errors.add(name, panel.t("This field is required."));
        return 0;
    }
    let Ok(value) = raw.parse::<i64>() else {
        errors.add(name, panel.t("Enter a whole number."));
        return 0;
    };
    if value < min {
        errors.add(
            name,
            panel
                .t("Ensure this value is greater than or equal to %(limit_value)s.")
                .replace("%(limit_value)s", &min.to_string()),
        );
    } else if let Some(max) = max.filter(|max| value > *max) {
        errors.add(
            name,
            panel
                .t("Ensure this value is less than or equal to %(limit_value)s.")
                .replace("%(limit_value)s", &max.to_string()),
        );
    }
    value
}

/// Django's `DiscountRuleForm`.
fn clean(panel: &Panel, input: &RuleInput) -> Result<Cleaned, InvalidInput> {
    let mut errors = InvalidInput::new();
    let method = input.method.as_deref().unwrap_or_default().trim();
    if method.is_empty() {
        errors.add("method", panel.t("This field is required."));
    } else if !METHODS.iter().any(|(value, _)| *value == method) {
        errors.add(
            "method",
            panel
                .t("Select a valid choice. %(value)s is not one of the available choices.")
                .replace("%(value)s", method),
        );
    }
    let quantity = whole(panel, ("quantity", input.quantity.as_ref()), (1, None), &mut errors);
    let percent = whole(panel, ("percent", input.percent.as_ref()), (0, Some(100)), &mut errors);
    let order = whole(panel, ("order", input.order.as_ref()), (0, None), &mut errors);
    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(Cleaned {
        method: method.to_owned(),
        quantity,
        percent,
        order,
    })
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Cleaned {
        method,
        quantity,
        percent,
        order,
    } = clean(&panel, &request.parse()?)?;
    let event_id = panel.event.id;
    let rule_id = db::query!(
        "INSERT INTO discount_rule (method, quantity, percent, \"order\", event_id)
         VALUES ({method}, {quantity}, {percent}, {order}, {event_id}) RETURNING id"
    )
    .insert_returning_id()
    .await?;
    tracing::info!(event_id, rule_id, user_id = panel.user_id, "discount rule created");
    inertia::flash("success", panel.t("Discount rule created."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}

pub(crate) async fn update(
    Params((slug, rule_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    if read(event_id, rule_id).await?.is_none() {
        return not_found(&panel);
    }
    let Cleaned {
        method,
        quantity,
        percent,
        order,
    } = clean(&panel, &request.parse()?)?;
    let changed = db::query!(
        "UPDATE discount_rule SET method = {method}, quantity = {quantity}, percent = {percent}, \"order\" = {order}
          WHERE id = {rule_id} AND event_id = {event_id}"
    )
    .update()
    .await?;
    if changed == 0 {
        return not_found(&panel);
    }
    tracing::info!(event_id, rule_id, user_id = panel.user_id, "discount rule updated");
    inertia::flash("success", panel.t("Discount rule saved."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}

pub(crate) async fn destroy(
    Params((slug, rule_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let deleted = db::query!("DELETE FROM discount_rule WHERE id = {rule_id} AND event_id = {event_id}")
        .delete()
        .await?;
    if deleted == 0 {
        return not_found(&panel);
    }
    tracing::info!(event_id, rule_id, user_id = panel.user_id, "discount rule deleted");
    inertia::flash("success", panel.t("Discount rule deleted."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}
