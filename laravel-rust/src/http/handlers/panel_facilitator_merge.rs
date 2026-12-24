//! The facilitators' merge tab (Django's `FacilitatorMergePageView`): collect facilitators
//! into a basket by search, then pick the target and reconcile what they disagree on.

use crate::http::handlers::panel_discounts::accreditation_label;
use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use serde_json::json;
use ts_rs::TS;

use crate::http::handlers::panel_facilitators::{ACCREDITATION_TYPES, log_changes_in};
use crate::http::handlers::panel_proposals::value_text;
use crate::http::handlers::sphere_guilds::place_user;
use crate::http::panel::{Panel, panel, query_pairs, query_value};
use crate::stamp::Stamp;

/// Django's `MIN_MERGE_FACILITATORS`.
const MIN_MERGE: usize = 2;

#[derive(Clone, db::FromRow)]
struct Row {
    id: i64,
    slug: String,
    display_name: String,
    user_id: Option<i64>,
    accreditation_type: String,
    organizer_id: Option<i64>,
    guild_id: Option<i64>,
}

/// A facilitator as the basket and the search results list it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "MergeCandidate")]
struct Candidate {
    slug: String,
    display_name: String,
    linked: bool,
}

impl From<&Row> for Candidate {
    fn from(row: &Row) -> Self {
        Self {
            slug: row.slug.clone(),
            display_name: row.display_name.clone(),
            linked: row.user_id.is_some(),
        }
    }
}

/// One answer a reconcile question offers: what is kept, how it reads, who holds it.
#[derive(Serialize, TS)]
#[ts(export, rename = "MergePick")]
struct Pick {
    value: String,
    label: String,
    sources: Option<String>,
    checked: bool,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "MergeFieldPick")]
struct FieldPick {
    id: i64,
    name: String,
    picks: Vec<Pick>,
}

/// The confirm screen: the target and every question the selection disagrees on.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "MergeConfirm")]
struct Confirm {
    targets: Vec<Pick>,
    names: Vec<Pick>,
    unanimous_name: Option<String>,
    accreditations: Vec<Pick>,
    unanimous_accreditation: Option<String>,
    fields: Vec<FieldPick>,
}

async fn event_rows(event_id: i64, slugs: &[String]) -> laravel::Result<Vec<Row>> {
    let rows: Vec<Row> = db::query!(
        "SELECT id, slug, display_name, user_id, accreditation_type, organizer_id, guild_id FROM facilitator
         WHERE event_id = {event_id} AND deleted_at IS NULL ORDER BY display_name, id"
    )
    .select_as()
    .await?;
    // NOTE: the caller's order is the answer's; a slug the event lacks drops out.
    Ok(slugs
        .iter()
        .filter_map(|slug| rows.iter().find(|row| row.slug == *slug).cloned())
        .collect())
}

fn unique(values: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = Vec::new();
    for value in values {
        if !seen.contains(&value) {
            seen.push(value);
        }
    }
    seen
}

#[derive(db::FromRow)]
struct FieldRow {
    id: i64,
    name: String,
}

#[derive(db::FromRow)]
struct ValueRow {
    facilitator_id: i64,
    field_id: i64,
    value: String,
}

/// Every answer the selection gave to the event's personal data fields, parsed.
async fn answers(event_id: i64, rows: &[Row]) -> laravel::Result<(Vec<FieldRow>, Vec<(i64, i64, serde_json::Value)>)> {
    let fields: Vec<FieldRow> =
        db::query!("SELECT id, name FROM personal_data_field WHERE event_id = {event_id} ORDER BY \"order\", name, id")
            .select_as()
            .await?;
    let values: Vec<ValueRow> = db::query!(
        "SELECT facilitator_id, field_id, CAST(value AS TEXT) AS value FROM personal_data_field_value
         WHERE event_id = {event_id} AND facilitator_id IS NOT NULL ORDER BY id"
    )
    .select_as()
    .await?;
    let held = values
        .into_iter()
        .filter(|value| rows.iter().any(|row| Some(row.id) == Some(value.facilitator_id)))
        .filter_map(|value| {
            let parsed: serde_json::Value = serde_json::from_str(&value.value).ok()?;
            let answered = match &parsed {
                serde_json::Value::Null => false,
                serde_json::Value::Bool(flag) => *flag,
                serde_json::Value::String(text) => !text.is_empty(),
                serde_json::Value::Array(items) => !items.is_empty(),
                serde_json::Value::Number(_) | serde_json::Value::Object(_) => true,
            };
            answered.then_some((value.facilitator_id, value.field_id, parsed))
        })
        .collect();
    Ok((fields, held))
}

/// Django's `field_reconcile`: per field, the distinct answers with who gave each, the
/// target's checked; a field everyone agrees on asks nothing.
fn field_groups(
    rows: &[Row],
    field_id: i64,
    held: &[(i64, i64, serde_json::Value)],
) -> Vec<(i64, serde_json::Value, Vec<i64>)> {
    let mut groups: Vec<(i64, serde_json::Value, Vec<i64>)> = Vec::new();
    for row in rows {
        let Some((_, _, value)) = held
            .iter()
            .find(|(holder, field, _)| *holder == row.id && *field == field_id)
        else {
            continue;
        };
        if let Some(group) = groups.iter_mut().find(|(_, existing, _)| existing == value) {
            group.2.push(row.id);
        } else {
            groups.push((row.id, value.clone(), vec![row.id]));
        }
    }
    groups
}

/// Django's `name_reconcile`: the distinct names, the target's checked, or the one they share.
fn name_picks(rows: &[Row], target: &Row) -> (Vec<Pick>, Option<String>) {
    let names = unique(rows.iter().map(|row| row.display_name.clone()));
    if let [only] = names.as_slice() {
        return (Vec::new(), Some(only.clone()));
    }
    let picks = names
        .into_iter()
        .map(|name| Pick {
            checked: name == target.display_name,
            label: name.clone(),
            value: name,
            sources: None,
        })
        .collect();
    (picks, None)
}

/// Django's `accreditation_reconcile`: each distinct accreditation with who holds it.
fn accreditation_picks(panel: &Panel, rows: &[Row], target: &Row) -> (Vec<Pick>, Option<String>) {
    let accreditations = unique(rows.iter().map(|row| row.accreditation_type.clone()));
    if let [only] = accreditations.as_slice() {
        return (Vec::new(), Some(only.clone()));
    }
    let picks = accreditations
        .into_iter()
        .map(|value| Pick {
            checked: value == target.accreditation_type,
            label: accreditation_label(panel, &value),
            sources: Some(
                rows.iter()
                    .filter(|row| row.accreditation_type == value)
                    .map(|row| row.display_name.clone())
                    .collect::<Vec<_>>()
                    .join(", "),
            ),
            value,
        })
        .collect();
    (picks, None)
}

async fn confirm_screen(panel: &Panel, rows: &[Row], target_slug: &str) -> laravel::Result<Confirm> {
    let Some(first) = rows.first() else {
        return Err(laravel::abort(404));
    };
    let target = rows.iter().find(|row| row.slug == target_slug).unwrap_or(first);
    let (name_picks, unanimous_name) = name_picks(rows, target);
    let (accreditation_picks, unanimous_accreditation) = accreditation_picks(panel, rows, target);
    let (fields, held) = answers(panel.event.id, rows).await?;
    let mut field_picks = Vec::new();
    for field in fields {
        let groups = field_groups(rows, field.id, &held);
        if groups.len() < 2 {
            continue;
        }
        let checked = groups
            .iter()
            .find(|(_, _, holders)| holders.contains(&target.id))
            .or_else(|| groups.first())
            .map_or(target.id, |group| group.0);
        let picks = groups
            .iter()
            .map(|(holder, value, holders)| Pick {
                value: holder.to_string(),
                label: value_text(panel, value),
                sources: Some(
                    rows.iter()
                        .filter(|row| holders.contains(&row.id))
                        .map(|row| row.display_name.clone())
                        .collect::<Vec<_>>()
                        .join(", "),
                ),
                checked: *holder == checked,
            })
            .collect();
        field_picks.push(FieldPick {
            id: field.id,
            name: field.name,
            picks,
        });
    }
    Ok(Confirm {
        targets: rows
            .iter()
            .map(|row| Pick {
                value: row.slug.clone(),
                label: row.display_name.clone(),
                sources: None,
                checked: row.id == target.id,
            })
            .collect(),
        names: name_picks,
        unanimous_name,
        accreditations: accreditation_picks,
        unanimous_accreditation,
        fields: field_picks,
    })
}

/// Django's `list_by_event` search: the name, the linked user's name or a text answer.
async fn search(event_id: i64, query: &str) -> laravel::Result<Vec<Row>> {
    let pattern = format!("%{query}%");
    let encoded = format!(
        "%{}%",
        serde_json::Value::String(query.to_owned())
            .to_string()
            .trim_matches('"')
    );
    db::query!(
        "SELECT f.id AS id, f.slug AS slug, f.display_name AS display_name, f.user_id AS user_id,
                f.accreditation_type AS accreditation_type, f.organizer_id AS organizer_id,
                f.guild_id AS guild_id
         FROM facilitator f LEFT JOIN \"user\" u ON u.id = f.user_id
         WHERE f.event_id = {event_id} AND f.deleted_at IS NULL
           AND (LOWER(f.display_name) LIKE LOWER({pattern}) OR LOWER(u.name) LIKE LOWER({pattern})
                OR EXISTS (SELECT 1 FROM personal_data_field_value v JOIN personal_data_field pf ON pf.id = v.field_id
                           WHERE v.facilitator_id = f.id AND pf.field_type IN ('text', 'discord')
                             AND (LOWER(CAST(v.value AS TEXT)) LIKE LOWER({pattern})
                                  OR LOWER(CAST(v.value AS TEXT)) LIKE LOWER({encoded}))))
         ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let pairs = query_pairs(panel.context.query.as_deref());
    let get = |key: &str| query_value(&pairs, key);
    let (add, remove) = (get("add"), get("remove"));
    let chosen = pairs
        .iter()
        .filter(|(name, _)| name == "facilitator_slugs")
        .map(|(_, value)| value.clone())
        .chain(Some(add));
    let slugs: Vec<String> = unique(chosen.filter(|value| *value != remove && !value.is_empty()));
    let basket = event_rows(panel.event.id, &slugs).await?;
    let confirming = !get("confirm").is_empty() && basket.len() >= MIN_MERGE;
    let confirm = if confirming {
        Some(confirm_screen(&panel, &basket, &get("target_slug")).await?)
    } else {
        None
    };
    let query = get("q");
    let results: Vec<Candidate> = if query.is_empty() || confirming {
        Vec::new()
    } else {
        search(panel.event.id, &query)
            .await?
            .iter()
            .filter(|row| !basket.iter().any(|held| held.id == row.id))
            .map(Candidate::from)
            .collect()
    };
    let basket: Vec<Candidate> = basket.iter().map(Candidate::from).collect();
    panel.set_title("Merge Facilitators");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/FacilitatorMerge",
        props! { shell, chrome, basket, query, results, confirm },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct MergeInput {
    #[serde(default)]
    facilitator_slugs: Vec<String>,
    target_slug: Option<String>,
    display_name: Option<String>,
    accreditation_type: Option<String>,
    #[serde(default)]
    keep: std::collections::BTreeMap<String, String>,
}

/// Django's `FacilitatorPanelService.merge`, or why it refuses.
enum Refusal {
    TooFew,
    NoTarget,
    NoDisplayName,
    BadAccreditation,
    MultipleLinked,
}

impl Refusal {
    fn message(&self, panel: &Panel) -> String {
        panel.t(match self {
            Self::TooFew => "Select at least two facilitators to merge.",
            Self::NoTarget => "Choose which of the selected facilitators the others merge into.",
            Self::NoDisplayName => "Choose the display name the merged facilitator keeps.",
            Self::BadAccreditation => "Choose the accreditation the merged facilitator keeps.",
            Self::MultipleLinked => {
                "These facilitators each have a linked user account. Unlink all but one before merging."
            }
        })
    }
}

struct Merge {
    target: Row,
    sources: Vec<Row>,
    display_name: String,
    accreditation: String,
    user_id: Option<i64>,
    /// The one linked account among the merged rows, the target's own included.
    linked_user: Option<i64>,
    organizer_id: Option<i64>,
    kept: Vec<(i64, i64, String)>,
}

async fn plan(panel: &Panel, input: MergeInput) -> laravel::Result<Result<Merge, Refusal>> {
    let slugs = unique(input.facilitator_slugs);
    if slugs.len() < MIN_MERGE {
        return Ok(Err(Refusal::TooFew));
    }
    let target_slug = input.target_slug.unwrap_or_default();
    if !slugs.contains(&target_slug) {
        return Ok(Err(Refusal::NoTarget));
    }
    let display_name = input.display_name.unwrap_or_default().trim().to_owned();
    if display_name.is_empty() {
        return Ok(Err(Refusal::NoDisplayName));
    }
    let accreditation = input.accreditation_type.unwrap_or_default();
    if !ACCREDITATION_TYPES.iter().any(|(key, _)| *key == accreditation) {
        return Ok(Err(Refusal::BadAccreditation));
    }
    let rows = event_rows(panel.event.id, &slugs).await?;
    if rows.len() != slugs.len() {
        return Err(laravel::abort(404));
    }
    let linked: Vec<i64> = rows.iter().filter_map(|row| row.user_id).collect();
    if linked.len() > 1 {
        return Ok(Err(Refusal::MultipleLinked));
    }
    let Some(target) = rows.iter().find(|row| row.slug == target_slug).cloned() else {
        return Ok(Err(Refusal::NoTarget));
    };
    let sources: Vec<Row> = rows.iter().filter(|row| row.id != target.id).cloned().collect();
    // NOTE: whoever holds the target keeps it; disagreeing sources leave it unassigned.
    let organizers = unique(
        sources
            .iter()
            .filter_map(|row| row.organizer_id)
            .map(|id| id.to_string()),
    );
    let organizer_id = match (target.organizer_id, organizers.as_slice()) {
        (None, [only]) => only.parse().ok(),
        _ => None,
    };
    let (fields, held) = answers(panel.event.id, &rows).await?;
    let mut kept = Vec::new();
    for field in &fields {
        let groups = field_groups(&rows, field.id, &held);
        let chosen = input
            .keep
            .get(&field.id.to_string())
            .and_then(|raw| raw.parse::<i64>().ok());
        let holder = match groups.as_slice() {
            [] => None,
            [only] => Some(only.0),
            _ => chosen
                .filter(|holder| groups.iter().any(|group| group.2.contains(holder)))
                .or_else(|| {
                    groups
                        .iter()
                        .any(|group| group.2.contains(&target.id))
                        .then_some(target.id)
                }),
        };
        if let Some(holder) = holder
            && let Some((_, _, value)) = held.iter().find(|(who, id, _)| *who == holder && *id == field.id)
        {
            kept.push((field.id, holder, value.to_string()));
        }
    }
    Ok(Ok(Merge {
        user_id: linked.first().copied().filter(|_| target.user_id.is_none()),
        linked_user: linked.first().copied(),
        target,
        sources,
        display_name,
        accreditation,
        organizer_id,
        kept,
    }))
}

/// Django's `_guild_to_place`: the guild the merge writes, if any. None when the surviving
/// account already has a membership (it is never moved), or when a target without an account
/// already holds a guild. Otherwise the target's guild (to move onto a membership) or the one
/// guild the sources agree on.
fn guild_to_place(merge: &Merge, has_membership: bool) -> Option<i64> {
    if has_membership {
        return None;
    }
    if let Some(held) = merge.target.guild_id {
        return merge.linked_user.map(|_| held);
    }
    let mut agreed = merge.sources.iter().filter_map(|source| source.guild_id);
    let first = agreed.next()?;
    agreed.all(|other| other == first).then_some(first)
}

/// Django's `_place_guild` after the target's update: an account joins the guild as a sphere
/// member, a row without an account takes the guild on itself.
async fn place_guild(panel: &Panel, merge: &Merge, now: &Stamp) -> laravel::Result<()> {
    let sphere_id = panel.context.sphere.id;
    let has_membership = match merge.linked_user {
        Some(user_id) => {
            db::query!("SELECT COUNT(*) FROM guild_membership WHERE sphere_id = {sphere_id} AND member_id = {user_id}")
                .scalar::<i64>()
                .await?
                .is_some_and(|found| found > 0)
        }
        None => false,
    };
    let Some(guild_id) = guild_to_place(merge, has_membership) else {
        return Ok(());
    };
    if let Some(user_id) = merge.linked_user {
        place_user(sphere_id, guild_id, user_id, now).await?;
    } else {
        let target_id = merge.target.id;
        db::query!(
            "UPDATE facilitator SET guild_id = {guild_id}
              WHERE id = {target_id} AND user_id IS NULL
                AND EXISTS (SELECT 1 FROM guild WHERE id = {guild_id} AND sphere_id = {sphere_id})"
        )
        .update()
        .await?;
    }
    Ok(())
}

/// The sources' sessions go to the target; the sources and everything hanging off them go.
async fn absorb(tx: &mut db::AnyTransaction<'_>, merge: &Merge, event_id: i64) -> laravel::Result<()> {
    let target_id = merge.target.id;
    for source in &merge.sources {
        let source_id = source.id;
        db::query!(
            tx,
            "INSERT INTO session_facilitators (session_id, facilitator_id)
             SELECT DISTINCT sf.session_id, {target_id} FROM session_facilitators sf
             WHERE sf.facilitator_id = {source_id} AND NOT EXISTS (
                 SELECT 1 FROM session_facilitators mine
                 WHERE mine.session_id = sf.session_id AND mine.facilitator_id = {target_id})"
        )
        .insert()
        .await?;
        db::query!(
            tx,
            "DELETE FROM session_facilitators WHERE facilitator_id = {source_id}"
        )
        .delete()
        .await?;
        db::query!(
            tx,
            "DELETE FROM personal_data_field_value WHERE facilitator_id = {source_id}"
        )
        .delete()
        .await?;
        db::query!(
            tx,
            "DELETE FROM facilitator_change_log WHERE facilitator_id = {source_id}"
        )
        .delete()
        .await?;
        db::query!(tx, "DELETE FROM discount WHERE facilitator_id = {source_id}")
            .delete()
            .await?;
        db::query!(
            tx,
            "DELETE FROM facilitator WHERE id = {source_id} AND event_id = {event_id}"
        )
        .delete()
        .await?;
    }
    Ok(())
}

/// Django's `_log_merge`: the trail an edit leaves, plus who the target absorbed. `old` is
/// the target's answers as they were before the merge wrote over them.
fn merge_changes(merge: &Merge, old: &[ValueRow]) -> Vec<serde_json::Value> {
    let absorbed: Vec<&str> = merge
        .sources
        .iter()
        .map(|source| source.display_name.as_str())
        .collect();
    let mut changes = vec![json!({"field": "merged_from", "field_id": null, "old": absorbed.join(", "), "new": ""})];
    let target = &merge.target;
    if target.display_name != merge.display_name {
        changes.push(
            json!({"field": "display_name", "field_id": null, "old": target.display_name, "new": merge.display_name}),
        );
    }
    if target.accreditation_type != merge.accreditation {
        changes.push(json!({
            "field": "accreditation_type", "field_id": null,
            "old": target.accreditation_type, "new": merge.accreditation,
        }));
    }
    for (field_id, _, value) in &merge.kept {
        let new: serde_json::Value = serde_json::from_str(value).unwrap_or_default();
        let before = old
            .iter()
            .find(|held| held.field_id == *field_id)
            .and_then(|held| serde_json::from_str::<serde_json::Value>(&held.value).ok())
            .unwrap_or_default();
        if before != new {
            changes.push(json!({"field": "", "field_id": field_id, "old": before, "new": new}));
        }
    }
    changes
}

/// The merge's writes, in one transaction: the target takes the reconciled values and the
/// sources' sessions; the sources and everything hanging off them go; the change log says so.
async fn apply(panel: &Panel, merge: &Merge) -> laravel::Result<()> {
    let event_id = panel.event.id;
    let now = panel.context.now_stored();
    let target_id = merge.target.id;
    write::transaction(async |tx| {
        // SAFETY: a session naming a source meanwhile would point at a row this deletes; a
        // merge that already took one of these leaves nothing to merge.
        let mut merged: Vec<i64> = merge.sources.iter().map(|source| source.id).collect();
        merged.push(target_id);
        merged.sort_unstable();
        for id in merged {
            if !write::lock_row("facilitator", id).await? {
                return Err(laravel::abort(404));
            }
        }
        let old: Vec<ValueRow> = db::query!(
            tx,
            "SELECT facilitator_id, field_id, CAST(value AS TEXT) AS value FROM personal_data_field_value
             WHERE facilitator_id = {target_id} AND event_id = {event_id}"
        )
        .select_as()
        .await?;
        db::query!(
            tx,
            "UPDATE facilitator SET display_name = {merge.display_name}, accreditation_type = {merge.accreditation},
                 user_id = COALESCE({merge.user_id}, user_id),
                 guild_id = CASE WHEN {merge.user_id} IS NULL THEN guild_id ELSE NULL END,
                 organizer_id = COALESCE(organizer_id, {merge.organizer_id})
             WHERE id = {target_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        place_guild(panel, merge, &now).await?;
        db::query!(
            tx,
            "DELETE FROM personal_data_field_value WHERE facilitator_id = {target_id} AND event_id = {event_id}"
        )
        .delete()
        .await?;
        for (field_id, _, value) in &merge.kept {
            let value = crate::dialect::JsonText(&value);
            db::query!(
                tx,
                "INSERT INTO personal_data_field_value (value, creation_time, modification_time, event_id, field_id,
                     facilitator_id)
                 VALUES ({value}, {now}, {now}, {event_id}, {field_id}, {target_id})"
            )
            .insert()
            .await?;
        }
        absorb(tx, merge, event_id).await?;
        log_changes_in(tx, (panel, target_id), &merge_changes(merge, &old), &now).await
    })
    .await?;
    Ok(())
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: MergeInput = request.parse()?;
    let merge = match plan(&panel, input).await? {
        Ok(merge) => merge,
        Err(refusal) => {
            inertia::flash("error", refusal.message(&panel))?;
            let back = crate::http::handlers::auth0::same_site_referer(&request)
                .filter(|url| url.contains("/facilitators/merge/"))
                .unwrap_or_else(|| panel.url("facilitators/merge/"));
            return Ok(Redirect::to(back).into_response());
        }
    };
    apply(&panel, &merge).await?;
    let event_id = panel.event.id;
    let merged: Vec<&str> = merge.sources.iter().map(|row| row.slug.as_str()).collect();
    crate::note!(event_id, target = %merge.target.slug, ?merged, user_id = panel.user_id, "facilitators merged");
    inertia::flash("success", panel.t("Facilitators merged successfully."))?;
    Ok(Redirect::to(panel.url("facilitators/")).into_response())
}
