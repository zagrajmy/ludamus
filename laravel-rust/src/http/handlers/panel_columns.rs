//! The columns choosers of the facilitators and proposals lists (Django's
//! `PanelColumnsPageView`): which columns each list shows, top to bottom, per event.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::panel::{Panel, panel};

/// Django's `FIELD_KEY_PREFIX`: a field column's key is `field_<pk>`.
const FIELD_PREFIX: &str = "field_";
const FORM_ERRORS: &str = "__all__";

/// Which list a chooser configures; the page words itself after it.
#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ColumnList")]
pub(crate) enum List {
    Facilitators,
    Proposals,
}

impl List {
    /// Django's `FACILITATOR_BUILTIN_KEYS` and `PROPOSAL_BUILTIN_KEYS` with their labels.
    const fn builtins(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Self::Facilitators => &[
                ("name", "Display Name"),
                ("linked", "Linked User"),
                ("guild", "Guild"),
                ("sessions", "Sessions"),
                ("accreditation", "Accreditation"),
                ("organizer", "Organizer"),
            ],
            Self::Proposals => &[
                ("title", "Title"),
                ("host", "Presenter name"),
                ("category", "Category"),
                ("status", "Status"),
                ("created", "Created"),
            ],
        }
    }

    const fn path(self) -> &'static str {
        match self {
            Self::Facilitators => "facilitators/",
            Self::Proposals => "proposals/",
        }
    }
}

/// One column: its key, the header it shows, and whether its cells hold a person's data.
#[derive(Clone, Serialize, TS)]
#[ts(export, rename = "ListColumn")]
pub(crate) struct Column {
    pub(crate) key: String,
    pub(crate) label: String,
    /// Session replay records a cell unless it is personal: a private field, or the
    /// organizer handling a facilitator.
    pub(crate) personal: bool,
}

/// Django's `PERSONAL_BUILTIN_KEYS`: built-in columns that name a person.
pub(crate) const PERSONAL_BUILTIN_KEYS: [&str; 1] = ["organizer"];

#[derive(db::FromRow)]
struct FieldRow {
    id: i64,
    name: String,
    is_public: bool,
}

#[derive(db::FromRow)]
struct SettingsRow {
    facilitator_columns: String,
    proposal_columns: String,
}

/// Django's `all_columns`: the built-ins in their default order, then the event's fields.
async fn all_columns(panel: &Panel, list: List) -> laravel::Result<Vec<Column>> {
    let event_id = panel.event.id;
    let fields: Vec<FieldRow> = match list {
        List::Facilitators => {
            db::query!(
                "SELECT id, name, is_public FROM personal_data_field WHERE event_id = {event_id} ORDER BY \"order\", name, id"
            )
            .select_as()
            .await?
        }
        List::Proposals => {
            db::query!("SELECT id, name, is_public FROM session_field WHERE event_id = {event_id} ORDER BY \"order\", name, id")
                .select_as()
                .await?
        }
    };
    let builtins = list.builtins().iter().map(|(key, label)| Column {
        key: (*key).to_owned(),
        label: panel.t(label),
        personal: PERSONAL_BUILTIN_KEYS.contains(key),
    });
    let fields = fields.into_iter().map(|field| Column {
        key: format!("{FIELD_PREFIX}{}", field.id),
        label: field.name,
        personal: !field.is_public,
    });
    Ok(builtins.chain(fields).collect())
}

async fn stored_keys(event_id: i64, list: List) -> laravel::Result<Vec<String>> {
    let row: Option<SettingsRow> = db::query!(
        "SELECT CAST(facilitator_columns AS TEXT) AS facilitator_columns, CAST(proposal_columns AS TEXT) AS proposal_columns
           FROM event_panel_settings WHERE event_id = {event_id}"
    )
    .select_one_as()
    .await?;
    let raw = row.map(|row| match list {
        List::Facilitators => row.facilitator_columns,
        List::Proposals => row.proposal_columns,
    });
    Ok(raw
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default())
}

/// Django's `columns_context`: the chosen columns in their order (the built-ins when
/// nothing is stored), then every other column.
pub(crate) async fn chooser(panel: &Panel, list: List) -> laravel::Result<(Vec<Column>, Vec<Column>)> {
    let all = all_columns(panel, list).await?;
    let mut keys = stored_keys(panel.event.id, list).await?;
    if keys.is_empty() {
        keys = list.builtins().iter().map(|(key, _)| (*key).to_owned()).collect();
    }
    let chosen: Vec<Column> = keys
        .iter()
        .filter_map(|key| all.iter().find(|column| column.key == *key).cloned())
        .collect();
    let available = all
        .into_iter()
        .filter(|column| !chosen.iter().any(|shown| shown.key == column.key))
        .collect();
    Ok((chosen, available))
}

/// The columns a list shows, for the list pages.
pub(crate) async fn shown(panel: &Panel, list: List) -> laravel::Result<Vec<Column>> {
    Ok(chooser(panel, list).await?.0)
}

async fn show(panel: &Panel, list: List) -> laravel::Result<Response> {
    let (chosen, available) = chooser(panel, list).await?;
    panel.set_title("Columns");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Columns", props! { shell, chrome, list, chosen, available }).into_response())
}

#[laravel::input]
pub(crate) struct ColumnsInput {
    #[serde(default)]
    columns: Vec<String>,
}

/// Django's `set_columns`: only this event's own columns, each once, in the order sent.
async fn store(panel: &Panel, list: List, input: ColumnsInput) -> laravel::Result<Response> {
    let all = all_columns(panel, list).await?;
    let mut keys: Vec<String> = Vec::new();
    for key in input.columns {
        if all.iter().any(|column| column.key == key) && !keys.contains(&key) {
            keys.push(key);
        }
    }
    if keys.is_empty() {
        let mut errors = InvalidInput::new();
        errors.add(FORM_ERRORS, panel.t("Pick at least one column to show."));
        return Err(errors.into());
    }
    let event_id = panel.event.id;
    let stored = serde_json::json!(keys).to_string();
    let (facilitators, proposals) = match list {
        List::Facilitators => (Some(stored), None),
        List::Proposals => (None, Some(stored)),
    };
    let facilitators = facilitators.as_ref().map(crate::dialect::JsonText);
    let proposals = proposals.as_ref().map(crate::dialect::JsonText);
    db::query!(
        "INSERT INTO event_panel_settings (event_id, facilitator_columns, proposal_columns)
         VALUES ({event_id}, COALESCE({facilitators}, '[]'), COALESCE({proposals}, '[]'))
         ON CONFLICT (event_id) DO UPDATE SET
             facilitator_columns = COALESCE({facilitators}, event_panel_settings.facilitator_columns),
             proposal_columns = COALESCE({proposals}, event_panel_settings.proposal_columns)"
    )
    .insert()
    .await?;
    crate::note!(event_id, ?keys, user_id = panel.user_id, "panel list columns updated");
    inertia::flash("success", panel.t("Columns updated."))?;
    Ok(Redirect::to(panel.url(list.path())).into_response())
}

pub(crate) async fn facilitators(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    show(&panel, List::Facilitators).await
}

pub(crate) async fn store_facilitators(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: ColumnsInput = request.parse()?;
    store(&panel, List::Facilitators, input).await
}

pub(crate) async fn proposals(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    show(&panel, List::Proposals).await
}

pub(crate) async fn store_proposals(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: ColumnsInput = request.parse()?;
    store(&panel, List::Proposals, input).await
}
