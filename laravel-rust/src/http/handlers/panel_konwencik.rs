//! Django's Konwencik agenda export page (`konwencik_export.py` over
//! `KonwencikExportService.get_settings_context` and `save_settings`): per-category icons,
//! per-track colours with a preview of the programme's combinations, the two override
//! fields and the sync switch, kept in the integration's `settings_json`. Every id the
//! form posts is scoped to the event before it reaches the blob, and the integration to
//! the event's own Konwencik exports.
//!
//! The run itself is `crate::konwencik`: "Export now" queues it and says what it ended with.

use std::collections::{BTreeMap, HashMap};

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::tz::TimeZone;
use laravel::validation::InvalidInput;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::http::context::parse_stored;
use crate::http::handlers::crowd::fields;
use crate::http::panel::{Choice, Panel, panel};
use crate::stamp::Stamp;

const ICON_MAX_LENGTH: usize = 64;
pub(crate) const KONWENCIK: &str = "konwencik-sheet-pusher";

/// Django's `KonwencikExportSettings`, keyed on pk throughout.
#[derive(Deserialize, Serialize, Default)]
pub(crate) struct Settings {
    #[serde(default)]
    pub(crate) category_icons: BTreeMap<i64, String>,
    #[serde(default)]
    pub(crate) track_colors: BTreeMap<i64, String>,
    #[serde(default)]
    pub(crate) photo_url_field_pk: Option<i64>,
    #[serde(default)]
    pub(crate) icon_field_pk: Option<i64>,
    #[serde(default)]
    pub(crate) sync_enabled: bool,
    // Held here, not in a column, so a wedged lock is hand-editable; saving clears it.
    #[serde(default)]
    pub(crate) export_lock_time: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct KonwencikIntegration {
    id: i64,
    display_name: String,
}

/// Django's `KonwencikLastRun`, as the page says it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct KonwencikLastRun {
    // In the reader's words.
    time: String,
    ok: bool,
    rows_written: i64,
    error_hint: String,
    too_long: i64,
    internal_tracks: i64,
}

/// One category's icon or one track's colour.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct KonwencikRow {
    pk: i64,
    name: String,
    value: String,
}

/// A category that is scheduled on a track, drawn as the cell Konwencik will show.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct KonwencikPreview {
    category_index: usize,
    track_index: usize,
    category: String,
}

#[derive(db::FromRow)]
pub(crate) struct IntegrationRow {
    pub(crate) id: i64,
    display_name: String,
    pub(crate) settings_json: String,
    pub(crate) last_run_json: String,
}

#[derive(db::FromRow)]
pub(crate) struct Named {
    pub(crate) id: i64,
    pub(crate) name: String,
}

/// Django's `_konwencik_integrations`: the event's Konwencik exports, the one named or the
/// first.
pub(crate) async fn integration(event_id: i64, pk: Option<i64>) -> laravel::Result<Option<IntegrationRow>> {
    db::query!(
        "SELECT id, display_name, settings_json, last_run_json FROM event_integration
          WHERE event_id = {event_id} AND kind = 'export' AND implementation = {KONWENCIK}
            AND ({pk} IS NULL OR id = {pk})
          ORDER BY id LIMIT 1"
    )
    .select_one_as()
    .await
}

pub(crate) async fn categories(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!("SELECT id, name FROM proposal_category WHERE event_id = {event_id} ORDER BY name, id")
        .select_as()
        .await
}

pub(crate) async fn public_tracks(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!("SELECT id, name FROM track WHERE event_id = {event_id} AND is_public ORDER BY name, id")
        .select_as()
        .await
}

pub(crate) async fn session_fields(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!(r#"SELECT id, name FROM session_field WHERE event_id = {event_id} ORDER BY "order", name"#)
        .select_as()
        .await
}

/// Django's `_programme_combinations`: each scheduled, alive session that fits Konwencik's
/// one midnight, as its category and its first public track by name, or no track for a
/// session in none. A session whose every track is internal is not programme.
pub(crate) async fn combinations(event_id: i64, zone: &TimeZone) -> laravel::Result<Vec<(i64, Option<i64>)>> {
    #[derive(db::FromRow)]
    struct Item {
        category_id: i64,
        start_time: Stamp,
        end_time: Stamp,
        track_id: Option<i64>,
        tracks: i64,
    }
    let items: Vec<Item> = db::query!(
        "SELECT s.category_id AS category_id, a.start_time AS start_time, a.end_time AS end_time,
                (SELECT t.id FROM session_tracks st JOIN track t ON t.id = st.track_id
                  WHERE st.session_id = s.id AND t.is_public ORDER BY t.name, t.id LIMIT 1) AS track_id,
                (SELECT COUNT(*) FROM session_tracks st WHERE st.session_id = s.id) AS tracks
           FROM agenda_item a JOIN session s ON s.id = a.session_id
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL AND s.category_id IS NOT NULL
          ORDER BY a.start_time, a.id"
    )
    .select_as()
    .await?;
    let local = |stored: &str| parse_stored(stored).map(|at| at.to_zoned_datetime(zone.clone()));
    let mut found = Vec::new();
    for item in items {
        let (Some(start), Some(end)) = (local(&item.start_time), local(&item.end_time)) else {
            continue;
        };
        if item.tracks > 0 && item.track_id.is_none() {
            continue;
        }
        let (start_day, end_day) = (start.date(), end.date());
        let fits = end_day == start_day || (start_day.tomorrow().ok() == Some(end_day) && end.time() < start.time());
        let pair = (item.category_id, item.track_id);
        if fits && !found.contains(&pair) {
            found.push(pair);
        }
    }
    Ok(found)
}

fn last_run(panel: &Panel, raw: &str) -> Option<KonwencikLastRun> {
    #[derive(Deserialize)]
    struct Stored {
        time: String,
        ok: bool,
        #[serde(default)]
        rows_written: i64,
        #[serde(default)]
        skipped: HashMap<String, i64>,
        #[serde(default)]
        error_hint: String,
    }
    let stored: Stored = serde_json::from_str(raw).ok()?;
    let local = panel.context.local(&stored.time)?;
    Some(KonwencikLastRun {
        time: crate::dates::render(panel.context.locale, &local, "j E Y, H:i"),
        ok: stored.ok,
        rows_written: stored.rows_written,
        error_hint: stored.error_hint,
        too_long: stored.skipped.get("too_long").copied().unwrap_or_default(),
        internal_tracks: stored.skipped.get("internal_tracks").copied().unwrap_or_default(),
    })
}

async fn render(panel: &Panel, pk: Option<i64>) -> laravel::Result<Response> {
    panel.set_title("Konwencik export");
    let event_id = panel.event.id;
    let found = integration(event_id, pk).await?;
    let Some(row) = found else {
        if pk.is_some() {
            inertia::flash("error", panel.t("Integration not found."))?;
            return Ok(Redirect::to(format!("/panel/event/{}/export/", panel.event.slug)).into_response());
        }
        let chrome = panel.chrome().await?;
        let shell = panel.shell().await?;
        let integration: Option<KonwencikIntegration> = None;
        return Ok(inertia::render("Panel/KonwencikExport", props! { shell, chrome, integration }).into_response());
    };
    let settings: Settings = serde_json::from_str(&row.settings_json).unwrap_or_default();
    let categories = categories(event_id).await?;
    let tracks = public_tracks(event_id).await?;
    let pairs = combinations(event_id, &panel.context.zone).await?;
    let mut previews = Vec::new();
    for (category_index, category) in categories.iter().enumerate() {
        for (track_index, track) in tracks.iter().enumerate() {
            if pairs.contains(&(category.id, Some(track.id))) {
                previews.push(KonwencikPreview {
                    category_index,
                    track_index,
                    category: category.name.clone(),
                });
            }
        }
    }
    let row_of = |named: &Named, stored: &BTreeMap<i64, String>| KonwencikRow {
        pk: named.id,
        name: named.name.clone(),
        value: stored.get(&named.id).cloned().unwrap_or_default(),
    };
    let icons: Vec<KonwencikRow> = categories.iter().map(|c| row_of(c, &settings.category_icons)).collect();
    let colors: Vec<KonwencikRow> = tracks.iter().map(|t| row_of(t, &settings.track_colors)).collect();
    let mut field_choices = vec![Choice {
        value: String::new(),
        label: panel.t("No override"),
    }];
    field_choices.extend(session_fields(event_id).await?.into_iter().map(|field| Choice {
        value: field.id.to_string(),
        label: field.name,
    }));
    let pick = |chosen: Option<i64>| chosen.map_or_else(String::new, |id| id.to_string());
    let last_run = last_run(panel, &row.last_run_json);
    let integration = Some(KonwencikIntegration {
        id: row.id,
        display_name: row.display_name,
    });
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/KonwencikExport",
        props! {
            shell, chrome, integration, lastRun => last_run, icons, colors, previews,
            fieldChoices => field_choices,
            photoUrlField => pick(settings.photo_url_field_pk),
            iconField => pick(settings.icon_field_pk),
            syncEnabled => settings.sync_enabled,
        },
    )
    .into_response())
}

/// Django's `KonwencikExportSettingsPageView.get` without a pk: the first export.
pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    render(&panel, None).await
}

pub(crate) async fn show(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    render(&panel, Some(pk)).await
}

/// Django's `KonwencikIconForm` and `KonwencikColorForm` rows: `prefix-N-pk` with its value.
fn formset(
    panel: &Panel,
    form: &HashMap<String, String>,
    (prefix, field): (&str, &str),
    errors: &mut InvalidInput,
) -> BTreeMap<i64, String> {
    let total = form
        .get(&format!("{prefix}-TOTAL_FORMS"))
        .and_then(|raw| raw.trim().parse::<usize>().ok())
        .unwrap_or_default()
        .min(1000);
    let mut kept = BTreeMap::new();
    for index in 0..total {
        let key = format!("{prefix}-{index}-{field}");
        let value = form.get(&key).map_or("", |raw| raw.trim()).to_owned();
        let Some(pk) = form
            .get(&format!("{prefix}-{index}-pk"))
            .and_then(|raw| raw.trim().parse::<i64>().ok())
        else {
            errors.add(format!("{prefix}-{index}-pk"), panel.t("This field is required."));
            continue;
        };
        if field == "icon" && value.chars().count() > ICON_MAX_LENGTH {
            errors.add(key, panel.t("Ensure this value has at most 64 characters."));
        } else if field == "color" && !value.is_empty() && !hex_color(&value) {
            errors.add(key, panel.t("Use a hex colour, e.g. #1e88e5."));
        } else if !value.is_empty() {
            kept.insert(pk, value);
        }
    }
    kept
}

fn hex_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value.chars().skip(1).all(|digit| digit.is_ascii_hexdigit())
}

/// Django's `KonwencikExportSettingsPageView.post` and `save_settings`: ids the page never
/// offered (another event's category, an internal track, a foreign field) are dropped.
pub(crate) async fn update(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    save(&panel, &request, Some(pk)).await
}

/// Django's `KonwencikExportSettingsPageView.post` without a pk: the first export's settings,
/// or the empty state where the event has none.
pub(crate) async fn update_first(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    save(&panel, &request, None).await
}

async fn save(panel: &Panel, request: &Request, pk: Option<i64>) -> laravel::Result<Response> {
    let event_id = panel.event.id;
    let Some(row) = integration(event_id, pk).await? else {
        if pk.is_none() {
            return render(panel, None).await;
        }
        inertia::flash("error", panel.t("Integration not found."))?;
        return Ok(Redirect::to(format!("/panel/event/{}/export/", panel.event.slug)).into_response());
    };
    let form = fields(request)?;
    let mut errors = InvalidInput::new();
    let icons = formset(panel, &form, ("icons", "icon"), &mut errors);
    let colors = formset(panel, &form, ("colors", "color"), &mut errors);
    let allowed_fields: Vec<i64> = session_fields(event_id).await?.iter().map(|field| field.id).collect();
    let mut override_of = |name: &str| -> Option<i64> {
        let raw = form.get(name).map_or("", |raw| raw.trim());
        if raw.is_empty() {
            return None;
        }
        let picked = raw.parse::<i64>().ok().filter(|field| allowed_fields.contains(field));
        if picked.is_none() {
            errors.add(
                name,
                panel.t("Select a valid choice. That choice is not one of the available choices."),
            );
        }
        picked
    };
    let photo_url_field_pk = override_of("photo_url_field");
    let icon_field_pk = override_of("icon_field");
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let allowed_categories: Vec<i64> = categories(event_id).await?.iter().map(|named| named.id).collect();
    let allowed_tracks: Vec<i64> = public_tracks(event_id).await?.iter().map(|named| named.id).collect();
    let settings = Settings {
        category_icons: icons
            .into_iter()
            .filter(|(category, _)| allowed_categories.contains(category))
            .collect(),
        track_colors: colors
            .into_iter()
            .filter(|(track, _)| allowed_tracks.contains(track))
            .collect(),
        photo_url_field_pk,
        icon_field_pk,
        sync_enabled: matches!(form.get("sync_enabled").map(String::as_str), Some("on" | "true" | "1")),
        export_lock_time: None,
    };
    let json = serde_json::to_string(&settings)?;
    let id = row.id;
    db::query!("UPDATE event_integration SET settings_json = {json} WHERE id = {id} AND event_id = {event_id}")
        .update()
        .await?;
    crate::note!(integration = id, event_id, "konwencik export settings saved");
    inertia::flash("success", panel.t("Export settings saved."))?;
    Ok(Redirect::to(format!("/panel/event/{}/export/{id}/", panel.event.slug)).into_response())
}

/// Django's `SKIP_MESSAGES` and the run's success line, in the reader's plural.
fn report(panel: &Panel, exported: &crate::konwencik::Exported) -> laravel::Result<()> {
    let counted = |one: &str, many: &str, count: i64| {
        panel
            .context
            .locale
            .n(one, many, u64::try_from(count).unwrap_or_default())
            .replace("%(count)d", &count.to_string())
    };
    let written = i64::try_from(exported.rows_written).unwrap_or(i64::MAX);
    inertia::flash(
        "success",
        counted("Exported %(count)d session.", "Exported %(count)d sessions.", written),
    )?;
    if exported.too_long > 0 {
        inertia::flash(
            "warning",
            counted(
                "%(count)d session skipped: longer than a day.",
                "%(count)d sessions skipped: longer than a day.",
                exported.too_long,
            ),
        )?;
    }
    if exported.internal_tracks > 0 {
        inertia::flash(
            "warning",
            counted(
                "%(count)d session skipped: every block it is in is internal.",
                "%(count)d sessions skipped: every block they are in is internal.",
                exported.internal_tracks,
            ),
        )?;
    }
    Ok(())
}

/// Django's `KonwencikExportActionView`: the tab rebuilt from the current schedule, and what
/// came of it said on the settings page.
pub(crate) async fn run(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    use crate::konwencik::Outcome;
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let missing = || -> laravel::Result<Response> {
        inertia::flash("error", panel.t("Integration not found."))?;
        Ok(Redirect::to(format!("/panel/event/{}/export/", panel.event.slug)).into_response())
    };
    if integration(event_id, Some(pk)).await?.is_none() {
        return missing();
    }
    crate::note!(
        integration = pk,
        event_id,
        user_id = panel.user_id,
        "konwencik export asked"
    );
    match crate::konwencik::export_now(event_id, pk).await? {
        Some(Outcome::NotFound) => return missing(),
        Some(Outcome::Exported(exported)) => report(&panel, &exported)?,
        Some(Outcome::InProgress) => {
            inertia::flash("error", panel.t("An export is already running, try again shortly."))?;
        }
        Some(Outcome::Failed(hint)) => {
            inertia::flash("error", panel.t("Export failed: %(error)s").replace("%(error)s", &hint))?;
        }
        None => inertia::flash("info", panel.t("In progress"))?,
    }
    Ok(Redirect::to(format!("/panel/event/{}/export/{pk}/", panel.event.slug)).into_response())
}
