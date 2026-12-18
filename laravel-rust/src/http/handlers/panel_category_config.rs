//! The parts of a category's configure page beyond its details (Django's
//! `ProposalCategorySettingsPageView`): the waiting-list mode, the allowed durations and the
//! session fields the category asks, with their order.

use std::collections::HashMap;

use laravel::db;
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_session_fields::Requirement;
use crate::http::panel::Panel;

const MICROSECONDS_PER_MINUTE: i64 = 60_000_000;
/// Django's `offer_claim_window_minutes` bounds: a week at most.
const MAX_CLAIM_MINUTES: i64 = 10_080;
const MAX_DURATION_HOURS: i64 = 24;
const MINUTES_PER_HOUR: i64 = 60;

/// Django's `PromotionMode`.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "CategoryPromotionMode")]
pub(crate) enum PromotionMode {
    Auto,
    OfferClaim,
}

impl PromotionMode {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "auto" => Some(Self::Auto),
            "offer_claim" => Some(Self::OfferClaim),
            _ => None,
        }
    }

    const fn stored(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::OfferClaim => "offer_claim",
        }
    }
}

/// A session field on the picker: chosen ones first, in the category's order.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "CategorySessionField")]
pub(crate) struct PickerField {
    id: i64,
    name: String,
    can_be_required: bool,
    requirement: Requirement,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "CategoryConfig")]
pub(crate) struct Config {
    promotion_mode: PromotionMode,
    offer_claim_window_minutes: i64,
    // ISO 8601 lengths such as `PT2H30M`.
    durations: Vec<String>,
    session_fields: Vec<PickerField>,
    proposal_count: i64,
}

#[derive(db::FromRow)]
struct ConfigRow {
    id: i64,
    promotion_mode: String,
    offer_claim_window: String,
    durations: String,
    proposals: i64,
}

#[derive(db::FromRow)]
struct FieldRow {
    id: i64,
    name: String,
    field_type: String,
    is_required: Option<bool>,
}

pub(crate) async fn load(event_id: i64, category_slug: &str) -> laravel::Result<Option<Config>> {
    let row: Option<ConfigRow> = db::query!(
        "SELECT c.id AS id, c.promotion_mode AS promotion_mode,
                CAST(c.offer_claim_window AS TEXT) AS offer_claim_window,
                COALESCE(CAST(c.durations AS TEXT), '[]') AS durations,
                (SELECT COUNT(*) FROM session s WHERE s.category_id = c.id AND s.deleted_at IS NULL) AS proposals
         FROM proposal_category c WHERE c.event_id = {event_id} AND c.slug = {category_slug}"
    )
    .select_one_as()
    .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let category_id = row.id;
    let fields: Vec<FieldRow> = db::query!(
        "SELECT f.id AS id, f.name AS name, f.field_type AS field_type, r.is_required AS is_required
         FROM session_field f
         LEFT JOIN session_field_requirement r ON r.field_id = f.id AND r.category_id = {category_id}
         WHERE f.event_id = {event_id}
         ORDER BY r.id IS NULL, r.\"order\", f.\"order\", f.name"
    )
    .select_as()
    .await?;
    let durations: Vec<String> = serde_json::from_str(&row.durations).unwrap_or_else(|error| {
        tracing::warn!(%error, category_id, "category durations unreadable; shown as none");
        Vec::new()
    });
    Ok(Some(Config {
        promotion_mode: PromotionMode::parse(&row.promotion_mode).unwrap_or(PromotionMode::Auto),
        offer_claim_window_minutes: crate::dialect::micros_from_text(&row.offer_claim_window).unwrap_or_default()
            / MICROSECONDS_PER_MINUTE,
        durations: durations.into_iter().filter(|iso| parse_iso(iso).is_some()).collect(),
        session_fields: fields
            .into_iter()
            .map(|field| PickerField {
                can_be_required: field.field_type != "checkbox",
                requirement: match field.is_required {
                    Some(true) => Requirement::Required,
                    Some(false) => Requirement::Optional,
                    None => Requirement::None,
                },
                id: field.id,
                name: field.name,
            })
            .collect(),
        proposal_count: row.proposals,
    }))
}

/// Django's `parse_duration`: hours and minutes of `PT<h>H<m>M`.
fn parse_iso(iso: &str) -> Option<(i64, i64)> {
    let rest = iso.strip_prefix("PT")?;
    let (hours, rest) = match rest.split_once('H') {
        Some((hours, rest)) => (hours.parse::<i64>().ok()?, rest),
        None => (0, rest),
    };
    let minutes = match rest.strip_suffix('M') {
        Some(minutes) => minutes.parse::<i64>().ok()?,
        None if rest.is_empty() => 0,
        None => return None,
    };
    (hours > 0 || minutes > 0).then_some((hours, minutes))
}

/// Django's `normalize_duration`: a readable length rebuilt as `PT<h>H<m>M`, or nothing.
pub(crate) fn normalize(iso: &str) -> Option<String> {
    let (hours, minutes) = parse_iso(iso.trim())?;
    let hours = hours.checked_add(minutes.checked_div(MINUTES_PER_HOUR)?)?;
    let minutes = minutes.checked_rem(MINUTES_PER_HOUR)?;
    if hours > MAX_DURATION_HOURS {
        return None;
    }
    let hours = if hours > 0 { format!("{hours}H") } else { String::new() };
    let minutes = if minutes > 0 {
        format!("{minutes}M")
    } else {
        String::new()
    };
    Some(format!("PT{hours}{minutes}"))
}

#[laravel::input]
pub(crate) struct ConfigInput {
    promotion_mode: Option<String>,
    offer_claim_window_minutes: Option<String>,
    /// The allowed durations, comma-separated.
    durations: Option<String>,
    session_field_order: Option<String>,
}

/// What a save writes besides the category's details.
pub(crate) struct Cleaned {
    promotion_mode: Option<PromotionMode>,
    offer_claim_window: Option<i64>,
    durations: String,
    requirements: Vec<(i64, bool, i64)>,
}

/// Django's `ProposalCategoryForm` waiting-list fields, the posted durations and
/// `parse_requirement_selection` for `session_field_<id>`, scoped to the event's fields.
pub(crate) async fn clean(panel: &Panel, request: &Request, errors: &mut InvalidInput) -> laravel::Result<Cleaned> {
    let input: ConfigInput = request.parse()?;
    let promotion_mode = match input.promotion_mode.as_deref().unwrap_or_default() {
        "" => None,
        raw => PromotionMode::parse(raw).or_else(|| {
            let message = panel
                .t("Select a valid choice. %(value)s is not one of the available choices.")
                .replace("%(value)s", raw);
            errors.add("promotion_mode", message);
            None
        }),
    };
    let raw_minutes = input.offer_claim_window_minutes.as_deref().map_or("", str::trim);
    let minutes = match Some(raw_minutes) {
        None | Some("") => None,
        Some(raw) => match raw.parse::<i64>() {
            Ok(value) if (1..=MAX_CLAIM_MINUTES).contains(&value) => Some(value),
            Ok(value) if value < 1 => {
                let message = panel
                    .t("Ensure this value is greater than or equal to %(limit_value)s.")
                    .replace("%(limit_value)s", "1");
                errors.add("offer_claim_window_minutes", message);
                None
            }
            Ok(_) => {
                let message = panel
                    .t("Ensure this value is less than or equal to %(limit_value)s.")
                    .replace("%(limit_value)s", &MAX_CLAIM_MINUTES.to_string());
                errors.add("offer_claim_window_minutes", message);
                None
            }
            Err(_) => {
                errors.add("offer_claim_window_minutes", panel.t("Enter a whole number."));
                None
            }
        },
    };
    if promotion_mode == Some(PromotionMode::OfferClaim) && raw_minutes.is_empty() {
        errors.add(
            "offer_claim_window_minutes",
            panel.t("Set how long a held seat waits for confirmation."),
        );
    }
    let durations: Vec<String> = input
        .durations
        .unwrap_or_default()
        .split(',')
        .filter_map(normalize)
        .collect();
    let durations = serde_json::to_string(&durations).map_err(|error| {
        tracing::error!(%error, "durations not serializable");
        laravel::abort(500)
    })?;
    let requirements = session_requirements(panel.event.id, request, input.session_field_order.as_deref()).await?;
    Ok(Cleaned {
        promotion_mode,
        offer_claim_window: minutes.and_then(|value| value.checked_mul(MICROSECONDS_PER_MINUTE)),
        durations,
        requirements,
    })
}

/// `(field, required, order)` for each of the event's fields the form includes.
async fn session_requirements(
    event_id: i64,
    request: &Request,
    order: Option<&str>,
) -> laravel::Result<Vec<(i64, bool, i64)>> {
    // NOTE: empty fields arrive as null, so every value is optional here.
    let form: HashMap<String, Option<String>> = request.parse()?;
    let order: Vec<i64> = order
        .unwrap_or_default()
        .split(',')
        .filter_map(|id| id.trim().parse().ok())
        .collect();
    let fields: Vec<crate::http::panel::Named> =
        db::query!("SELECT id, name FROM session_field WHERE event_id = {event_id}")
            .select_as()
            .await?;
    let mut asked = Vec::new();
    for field in fields {
        let required = match form
            .get(&format!("session_field_{}", field.id))
            .and_then(Option::as_deref)
        {
            Some("required") => true,
            Some("optional") => false,
            _ => continue,
        };
        let position = order.iter().position(|id| *id == field.id).unwrap_or_default();
        asked.push((field.id, required, i64::try_from(position).unwrap_or_default()));
    }
    Ok(asked)
}

/// Writes the cleaned extras for the category, in the caller's transaction.
pub(crate) async fn save(tx: &mut db::AnyTransaction<'_>, category_id: i64, cleaned: &Cleaned) -> laravel::Result<()> {
    let mode = cleaned.promotion_mode.map(PromotionMode::stored);
    let window = cleaned.offer_claim_window.map(crate::dialect::DjangoDuration);
    let durations = &cleaned.durations;
    let durations = crate::dialect::JsonText(&durations);
    db::query!(
        tx,
        "UPDATE proposal_category SET durations = {durations},
             promotion_mode = COALESCE({mode}, promotion_mode),
             offer_claim_window = COALESCE(CAST({window} AS INTERVAL), offer_claim_window)
         WHERE id = {category_id}"
    )
    .update()
    .await?;
    db::query!(
        tx,
        "DELETE FROM session_field_requirement WHERE category_id = {category_id}"
    )
    .delete()
    .await?;
    for &(field_id, is_required, order) in &cleaned.requirements {
        db::query!(
            tx,
            "INSERT INTO session_field_requirement (is_required, category_id, field_id, \"order\")
             VALUES ({is_required}, {category_id}, {field_id}, {order})"
        )
        .insert()
        .await?;
    }
    Ok(())
}
