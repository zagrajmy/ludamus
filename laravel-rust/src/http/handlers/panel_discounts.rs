//! Django's discounts roster (`DiscountsPageView`, `DiscountCreatePageView`,
//! `DiscountEditPageView`, `DiscountDeleteActionView`, `DiscountSyncActionView`): every
//! facilitator of the event with the discount they hold, narrowed by accreditation, a discount
//! assigned from a dialog, edited, removed, or derived from the agenda by the rules. Every id
//! the request names is scoped to the event.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Locale;
use crate::http::handlers::panel_facilitators::ACCREDITATION_TYPES;
use crate::http::panel::{Choice, Named, Panel, panel, query_pairs, query_value, safe_next};

/// Django's `DiscountKind`.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
enum DiscountKind {
    Percent,
    Amount,
}

impl DiscountKind {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "percent" => Some(Self::Percent),
            "amount" => Some(Self::Amount),
            _ => None,
        }
    }

    const fn value(self) -> &'static str {
        match self {
            Self::Percent => "percent",
            Self::Amount => "amount",
        }
    }
}

#[derive(db::FromRow)]
struct RosterRow {
    id: i64,
    display_name: String,
    accreditation_type: String,
    discount_id: Option<i64>,
    kind: Option<String>,
    value: Option<f64>,
    note: Option<String>,
    from_rules: Option<bool>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct HeldDiscount {
    id: i64,
    kind: DiscountKind,
    // Django's `DecimalField` with two places, as it prints.
    value: String,
    note: String,
    from_rules: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct DiscountRow {
    facilitator_id: i64,
    name: String,
    accreditation: String,
    discount: Option<HeldDiscount>,
}

pub(crate) fn accreditation_label(panel: &Panel, value: &str) -> String {
    ACCREDITATION_TYPES
        .iter()
        .find(|(key, _)| *key == value)
        .map_or_else(|| value.to_owned(), |(_, label)| panel.t(label))
}

fn amount(value: f64) -> String {
    format!("{value:.2}")
}

/// The amount as the page prints it: Polish writes a decimal comma.
fn shown_amount(panel: &Panel, value: f64) -> String {
    match panel.context.locale {
        Locale::En => amount(value),
        Locale::Pl => amount(value).replace('.', ","),
    }
}

fn chosen_accreditation(panel: &Panel) -> String {
    let pairs = query_pairs(panel.context.query.as_deref());
    let wanted = query_value(&pairs, "accreditation");
    if ACCREDITATION_TYPES.iter().any(|(key, _)| *key == wanted) {
        wanted
    } else {
        String::new()
    }
}

/// The roster, filters kept: where every write here goes back to.
fn roster_url(panel: &Panel, accreditation: &str) -> String {
    let base = panel.url("discounts/");
    if accreditation.is_empty() {
        base
    } else {
        format!("{base}?accreditation={accreditation}")
    }
}

/// Everyone the event knows has a line, accreditation "none" included.
pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let accreditation = chosen_accreditation(&panel);
    let every = accreditation.is_empty();
    let found: Vec<RosterRow> = db::query!(
        "SELECT f.id AS id, f.display_name AS display_name, f.accreditation_type AS accreditation_type,
                d.id AS discount_id, d.kind AS kind, CAST(d.value AS DOUBLE PRECISION) AS value, d.note AS note,
                d.from_rules AS from_rules
           FROM facilitator f
           LEFT JOIN discount d ON d.facilitator_id = f.id AND d.event_id = {event_id} AND d.deleted_at IS NULL
          WHERE f.event_id = {event_id} AND f.deleted_at IS NULL
            AND ({every} OR f.accreditation_type = {accreditation})
          ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await?;
    let rows: Vec<DiscountRow> = found
        .into_iter()
        .map(|row| DiscountRow {
            discount: row.discount_id.and_then(|id| {
                Some(HeldDiscount {
                    id,
                    kind: DiscountKind::parse(row.kind.as_deref()?)?,
                    value: shown_amount(&panel, row.value.unwrap_or_default()),
                    note: row.note.clone().unwrap_or_default(),
                    from_rules: row.from_rules.unwrap_or_default(),
                })
            }),
            accreditation: accreditation_label(&panel, &row.accreditation_type),
            facilitator_id: row.id,
            name: row.display_name,
        })
        .collect();
    let accreditations: Vec<Choice> = ACCREDITATION_TYPES
        .iter()
        .map(|(value, label)| Choice {
            value: (*value).to_owned(),
            label: panel.t(label),
        })
        .collect();
    let kinds = kind_choices(&panel);
    let back = roster_url(&panel, &accreditation);
    let pairs = query_pairs(panel.context.query.as_deref());
    let assign = query_value(&pairs, "assign").parse::<i64>().ok();
    panel.set_title("Discounts");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/Discounts",
        props! { shell, chrome, rows, accreditation, accreditations, kinds, back, assign },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct DiscountInput {
    kind: Option<String>,
    value: Option<String>,
    note: Option<String>,
}

/// Django's `DiscountForm`: a kind, a positive value of two places at most, a short note.
fn clean(panel: &Panel, input: DiscountInput) -> Result<(DiscountKind, String, String), InvalidInput> {
    let mut errors = InvalidInput::new();
    let kind = DiscountKind::parse(input.kind.as_deref().unwrap_or_default());
    if kind.is_none() {
        errors.add("kind", panel.t("Select a valid choice."));
    }
    let typed = input.value.unwrap_or_default().trim().to_owned();
    let (whole, places) = typed.split_once('.').unwrap_or((typed.as_str(), ""));
    let parsed = typed.parse::<f64>().ok().filter(|value| value.is_finite());
    let refusal = match parsed {
        _ if typed.is_empty() => Some("Value is required."),
        None => Some("Enter a number."),
        Some(value) if value < 0.01 => Some("Value must be greater than zero."),
        Some(_) if places.len() > 2 || whole.len() > 8 => Some("Ensure that there are no more than 2 decimal places."),
        Some(_) => None,
    };
    if let Some(message) = refusal {
        errors.add("value", panel.t(message));
    }
    let note = input.note.unwrap_or_default().trim().to_owned();
    if note.chars().count() > 255 {
        errors.add("note", panel.t("Ensure this value has at most 255 characters."));
    }
    match (kind, parsed) {
        (Some(kind), Some(value)) if errors.is_empty() => Ok((kind, amount(value), note)),
        _ => Err(errors),
    }
}

/// Assigns a hand-set discount to one of the event's facilitators.
pub(crate) async fn assign(
    Params((slug, facilitator_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let back = safe_next(&request, panel.url("discounts/"));
    let owned: Option<Named> = db::query!(
        "SELECT id, display_name AS name FROM facilitator
          WHERE id = {facilitator_id} AND event_id = {event_id} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    if owned.is_none() {
        inertia::flash("error", panel.t("Facilitator not found."))?;
        return Ok(Redirect::to(back).into_response());
    }
    let (kind, value, note) = match clean(&panel, request.parse()?) {
        Ok(cleaned) => cleaned,
        Err(errors) => return Err(errors.into()),
    };
    let kind = kind.value();
    let now = panel.context.now_stored();
    let created = db::query!(
        "INSERT INTO discount (deleted_at, kind, value, note, creation_time, modification_time, event_id,
             facilitator_id, from_rules)
         SELECT NULL, {kind}, CAST({value} AS NUMERIC), {note}, {now}, {now}, {event_id}, {facilitator_id}, FALSE
          WHERE NOT EXISTS (SELECT 1 FROM discount WHERE event_id = {event_id}
                              AND facilitator_id = {facilitator_id} AND deleted_at IS NULL)"
    )
    .update()
    .await?;
    if created == 0 {
        inertia::flash("error", panel.t("This facilitator already has a discount."))?;
        return Ok(Redirect::to(back).into_response());
    }
    crate::note!(event_id, facilitator_id, user_id = panel.user_id, "discount assigned");
    inertia::flash("success", panel.t("Discount assigned successfully."))?;
    Ok(Redirect::to(back).into_response())
}

/// Soft-deletes one of the event's live discounts.
pub(crate) async fn destroy(
    Params((slug, discount_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let back = safe_next(&request, panel.url("discounts/"));
    let now = panel.context.now_stored();
    let removed = db::query!(
        "UPDATE discount SET deleted_at = {now}
          WHERE id = {discount_id} AND event_id = {event_id} AND deleted_at IS NULL"
    )
    .update()
    .await?;
    if removed == 0 {
        inertia::flash("error", panel.t("Discount not found."))?;
        return Ok(Redirect::to(back).into_response());
    }
    crate::note!(event_id, discount_id, user_id = panel.user_id, "discount removed");
    inertia::flash("success", panel.t("Discount removed successfully."))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's GET on the assign URL: the roster with that facilitator's dialog open.
pub(crate) async fn assign_page(
    Params((slug, facilitator_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let owned: Option<Named> = db::query!(
        "SELECT id, display_name AS name FROM facilitator
          WHERE id = {facilitator_id} AND event_id = {event_id} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    if owned.is_none() {
        inertia::flash("error", panel.t("Facilitator not found."))?;
        return Ok(Redirect::to(safe_next(&request, panel.url("discounts/"))).into_response());
    }
    Ok(Redirect::to(format!("{}?assign={facilitator_id}", panel.url("discounts/"))).into_response())
}

#[derive(db::FromRow)]
struct HeldRow {
    name: String,
    kind: String,
    value: f64,
    note: String,
}

/// The discount form, as stored or as typed.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct DiscountEditForm {
    id: i64,
    facilitator: String,
    kind: String,
    value: String,
    note: String,
}

async fn held(event_id: i64, discount_id: i64) -> laravel::Result<Option<HeldRow>> {
    db::query!(
        "SELECT f.display_name AS name, d.kind AS kind,
                CAST(d.value AS REAL) AS value, d.note AS note
           FROM discount d JOIN facilitator f ON f.id = d.facilitator_id
          WHERE d.id = {discount_id} AND d.event_id = {event_id} AND d.deleted_at IS NULL"
    )
    .select_one_as()
    .await
}

fn kind_choices(panel: &Panel) -> Vec<Choice> {
    [(DiscountKind::Percent, "Percent"), (DiscountKind::Amount, "Amount")]
        .into_iter()
        .map(|(kind, label)| Choice {
            value: kind.value().to_owned(),
            label: panel.t(label),
        })
        .collect()
}

/// Django's `panel/discounts/edit.html` for one of the event's live discounts.
pub(crate) async fn edit(
    Params((slug, discount_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let back = safe_next(&request, panel.url("discounts/"));
    let Some(row) = held(panel.event.id, discount_id).await? else {
        inertia::flash("error", panel.t("Discount not found."))?;
        return Ok(Redirect::to(back).into_response());
    };
    let form = DiscountEditForm {
        id: discount_id,
        facilitator: row.name,
        kind: row.kind,
        value: amount(row.value),
        note: row.note,
    };
    let kinds = kind_choices(&panel);
    panel.set_title("Edit discount");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/DiscountEdit", props! { shell, chrome, form, kinds, back }).into_response())
}

/// Saves the form onto the discount; an edited discount is a hand-set one, which the agenda
/// sync leaves alone (Django's `from_rules=False`).
pub(crate) async fn update(
    Params((slug, discount_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let back = safe_next(&request, panel.url("discounts/"));
    if held(event_id, discount_id).await?.is_none() {
        inertia::flash("error", panel.t("Discount not found."))?;
        return Ok(Redirect::to(back).into_response());
    }
    let (kind, value, note) = clean(&panel, request.parse()?)?;
    let kind = kind.value();
    let now = panel.context.now_stored();
    let changed = db::query!(
        "UPDATE discount SET kind = {kind}, value = CAST({value} AS NUMERIC), note = {note}, from_rules = FALSE,
                modification_time = {now}
          WHERE id = {discount_id} AND event_id = {event_id} AND deleted_at IS NULL"
    )
    .update()
    .await?;
    if changed == 0 {
        inertia::flash("error", panel.t("Discount not found."))?;
        return Ok(Redirect::to(back).into_response());
    }
    crate::note!(event_id, discount_id, user_id = panel.user_id, "discount updated");
    inertia::flash("success", panel.t("Discount updated successfully."))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's "Apply agenda": creators marked and unmarked, rule discounts set and withdrawn.
pub(crate) async fn sync(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = safe_next(&request, panel.url("discounts/"));
    let synced =
        crate::discount_sync::apply_from_agenda(panel.event.id, panel.user_id, laravel::now().timestamp()).await?;
    let message = panel
        .t("Agenda applied — marked as creators: %(marked)d, unmarked: %(unmarked)d, discounts assigned: %(set)d, discounts withdrawn: %(cleared)d.")
        .replace("%(marked)d", &synced.marked.to_string())
        .replace("%(unmarked)d", &synced.unmarked.to_string())
        .replace("%(set)d", &synced.set.to_string())
        .replace("%(cleared)d", &synced.cleared.to_string());
    inertia::flash("success", message)?;
    Ok(Redirect::to(back).into_response())
}
