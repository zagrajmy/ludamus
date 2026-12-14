//! Django's enrollment settings tab (`EventEnrollmentSettingsPageView` and the window create,
//! edit and delete views): when enrollment opens, how many seats it opens and who may enroll.
//! Every window id the request names is scoped to the event.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Locale;
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;

/// Where the period error goes: Django's non-field errors.
const NON_FIELD: &str = "__all__";

/// One enrollment window as stored.
#[derive(db::FromRow)]
pub(crate) struct WindowRow {
    pub(crate) id: i64,
    pub(crate) start_time: Stamp,
    pub(crate) end_time: Stamp,
    pub(crate) percentage_slots: i64,
    pub(crate) max_waitlist_sessions: i64,
    pub(crate) limit_to_end_time: bool,
    pub(crate) restrict_to_configured_users: bool,
    pub(crate) allow_anonymous_enrollment: bool,
    pub(crate) banner_text: String,
}

/// Where a window stands against the clock.
#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
enum WindowStatus {
    Ended,
    Upcoming,
    Active,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct WindowListed {
    id: i64,
    opens: String,
    closes: String,
    percentage: i64,
    restricted: bool,
    anonymous: bool,
    status: WindowStatus,
}

const fn datetime_format(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "N j, Y, P",
        Locale::Pl => "j E Y H:i",
    }
}

/// The event's enrollment windows, earliest first.
pub(crate) async fn windows(event_id: i64) -> laravel::Result<Vec<WindowRow>> {
    db::query!(
        "SELECT id, start_time, end_time, percentage_slots, max_waitlist_sessions, limit_to_end_time,
                restrict_to_configured_users, allow_anonymous_enrollment, banner_text
           FROM enrollment_config WHERE event_id = {event_id} ORDER BY start_time, id"
    )
    .select_as()
    .await
}

fn settings_url(panel: &Panel) -> String {
    panel.url("settings/enrollment/")
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let now = panel.context.now_stored();
    let format = datetime_format(panel.context.locale);
    let label = |stored: &str| {
        panel
            .context
            .local(stored)
            .map_or_default(|at| dates::render(panel.context.locale, &at, format))
    };
    let listed: Vec<WindowListed> = windows(panel.event.id)
        .await?
        .into_iter()
        .map(|window| WindowListed {
            status: if window.end_time <= now {
                WindowStatus::Ended
            } else if window.start_time > now {
                WindowStatus::Upcoming
            } else {
                WindowStatus::Active
            },
            opens: label(&window.start_time),
            closes: label(&window.end_time),
            id: window.id,
            percentage: window.percentage_slots,
            restricted: window.restrict_to_configured_users,
            anonymous: window.allow_anonymous_enrollment,
        })
        .collect();
    panel.set_title("Enrollment Settings");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/EnrollmentWindows", props! { shell, chrome, windows => listed }).into_response())
}

/// The window form's fields, as stored or as typed.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct EnrollmentWindowForm {
    id: Option<i64>,
    start_time: String,
    end_time: String,
    percentage_slots: String,
    max_waitlist_sessions: String,
    limit_to_end_time: bool,
    restrict_to_configured_users: bool,
    allow_anonymous_enrollment: bool,
    banner_text: String,
}

async fn render_form(panel: &Panel, form: EnrollmentWindowForm) -> laravel::Result<Response> {
    panel.set_title(if form.id.is_some() {
        "Edit Enrollment Window"
    } else {
        "Add Enrollment Window"
    });
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/EnrollmentWindowForm", props! { shell, chrome, form }).into_response())
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let form = EnrollmentWindowForm {
        id: None,
        start_time: String::new(),
        end_time: String::new(),
        percentage_slots: "100".to_owned(),
        max_waitlist_sessions: "10".to_owned(),
        limit_to_end_time: false,
        restrict_to_configured_users: false,
        allow_anonymous_enrollment: false,
        banner_text: String::new(),
    };
    render_form(&panel, form).await
}

pub(crate) async fn edit(
    Params((slug, window_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(window) = windows(panel.event.id)
        .await?
        .into_iter()
        .find(|window| window.id == window_id)
    else {
        return not_found(&panel);
    };
    let form = EnrollmentWindowForm {
        id: Some(window.id),
        start_time: panel.context.local_input(&window.start_time),
        end_time: panel.context.local_input(&window.end_time),
        percentage_slots: window.percentage_slots.to_string(),
        max_waitlist_sessions: window.max_waitlist_sessions.to_string(),
        limit_to_end_time: window.limit_to_end_time,
        restrict_to_configured_users: window.restrict_to_configured_users,
        allow_anonymous_enrollment: window.allow_anonymous_enrollment,
        banner_text: window.banner_text,
    };
    render_form(&panel, form).await
}

#[laravel::input]
pub(crate) struct WindowInput {
    start_time: Option<String>,
    end_time: Option<String>,
    percentage_slots: Option<String>,
    max_waitlist_sessions: Option<String>,
    limit_to_end_time: Option<String>,
    restrict_to_configured_users: Option<String>,
    allow_anonymous_enrollment: Option<String>,
    banner_text: Option<String>,
}

/// A window as the form or a tool cleaned it.
pub(crate) struct Cleaned {
    pub(crate) start_time: Stamp,
    pub(crate) end_time: Stamp,
    pub(crate) percentage_slots: i64,
    pub(crate) max_waitlist_sessions: i64,
    pub(crate) limit_to_end_time: bool,
    pub(crate) restrict_to_configured_users: bool,
    pub(crate) allow_anonymous_enrollment: bool,
    pub(crate) banner_text: String,
}

/// Adds a window to the event and answers its id.
pub(crate) async fn insert(event_id: i64, window: Cleaned) -> laravel::Result<i64> {
    let Cleaned {
        start_time,
        end_time,
        percentage_slots,
        max_waitlist_sessions,
        limit_to_end_time,
        restrict_to_configured_users,
        allow_anonymous_enrollment,
        banner_text,
    } = window;
    let window_id = db::query!(
        "INSERT INTO enrollment_config (start_time, end_time, percentage_slots, event_id, limit_to_end_time,
             banner_text, max_waitlist_sessions, restrict_to_configured_users, allow_anonymous_enrollment)
         VALUES ({start_time}, {end_time}, {percentage_slots}, {event_id}, {limit_to_end_time}, {banner_text},
             {max_waitlist_sessions}, {restrict_to_configured_users}, {allow_anonymous_enrollment})
         RETURNING id"
    )
    .insert_returning_id()
    .await?;
    Ok(window_id.unwrap_or_default())
}

/// Saves the event's window `window_id`; `false` when the event has no such window.
pub(crate) async fn save(event_id: i64, window_id: i64, window: Cleaned) -> laravel::Result<bool> {
    let Cleaned {
        start_time,
        end_time,
        percentage_slots,
        max_waitlist_sessions,
        limit_to_end_time,
        restrict_to_configured_users,
        allow_anonymous_enrollment,
        banner_text,
    } = window;
    let changed = db::query!(
        "UPDATE enrollment_config SET start_time = {start_time}, end_time = {end_time},
                percentage_slots = {percentage_slots}, limit_to_end_time = {limit_to_end_time},
                banner_text = {banner_text}, max_waitlist_sessions = {max_waitlist_sessions},
                restrict_to_configured_users = {restrict_to_configured_users},
                allow_anonymous_enrollment = {allow_anonymous_enrollment}
          WHERE id = {window_id} AND event_id = {event_id}"
    )
    .update()
    .await?;
    Ok(changed > 0)
}

/// Deletes the event's window `window_id` with its user and domain access rules, as Django's
/// cascade does; `false` when the event has no such window.
pub(crate) async fn delete(event_id: i64, window_id: i64) -> laravel::Result<bool> {
    write::transaction(async |tx| {
        let owned = db::query!(
            tx,
            "SELECT COUNT(*) FROM enrollment_config WHERE id = {window_id} AND event_id = {event_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if owned == 0 {
            return Ok(false);
        }
        db::query!(
            tx,
            "DELETE FROM user_enrollment_config WHERE enrollment_config_id = {window_id}"
        )
        .delete()
        .await?;
        db::query!(
            tx,
            "DELETE FROM domain_enrollment_config WHERE enrollment_config_id = {window_id}"
        )
        .delete()
        .await?;
        db::query!(
            tx,
            "DELETE FROM enrollment_config WHERE id = {window_id} AND event_id = {event_id}"
        )
        .delete()
        .await?;
        Ok(true)
    })
    .await
}

fn checked(value: Option<&String>) -> bool {
    value.is_some_and(|raw| !raw.is_empty() && raw != "false" && raw != "0")
}

fn whole(panel: &Panel, typed: Option<&String>, range: (i64, Option<i64>)) -> Result<i64, String> {
    let typed = typed.map_or("", |raw| raw.trim());
    if typed.is_empty() {
        return Err(panel.t("This field is required."));
    }
    let value: i64 = typed.parse().map_err(|_unparsed| panel.t("Enter a whole number."))?;
    let (low, high) = range;
    if value < low {
        return Err(panel
            .t("Ensure this value is greater than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", &low.to_string()));
    }
    if let Some(high) = high
        && value > high
    {
        return Err(panel
            .t("Ensure this value is less than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", &high.to_string()));
    }
    Ok(value)
}

/// Django's `EnrollmentWindowForm`.
fn clean(panel: &Panel, input: &WindowInput) -> Result<Cleaned, InvalidInput> {
    let mut errors = InvalidInput::new();
    let mut moment = |field: &str, typed: Option<&String>| {
        let typed = typed.map_or("", |raw| raw.trim());
        if typed.is_empty() {
            errors.add(field, panel.t("This field is required."));
            return None;
        }
        let stored = panel.context.stored_from_input(typed);
        if stored.is_none() {
            errors.add(field, panel.t("Enter a valid date/time."));
        }
        stored
    };
    let start = moment("start_time", input.start_time.as_ref());
    let end = moment("end_time", input.end_time.as_ref());
    let percentage = whole(panel, input.percentage_slots.as_ref(), (1, Some(100)))
        .map_err(|message| errors.add("percentage_slots", message))
        .ok();
    let waitlist = whole(panel, input.max_waitlist_sessions.as_ref(), (0, None))
        .map_err(|message| errors.add("max_waitlist_sessions", message))
        .ok();
    if let (Some(start), Some(end)) = (&start, &end)
        && start >= end
    {
        errors.add(NON_FIELD, panel.t("Enrollment must close after it opens."));
    }
    match (start, end, percentage, waitlist) {
        (Some(start_time), Some(end_time), Some(percentage_slots), Some(max_waitlist_sessions))
            if errors.is_empty() =>
        {
            Ok(Cleaned {
                start_time,
                end_time,
                percentage_slots,
                max_waitlist_sessions,
                limit_to_end_time: checked(input.limit_to_end_time.as_ref()),
                restrict_to_configured_users: checked(input.restrict_to_configured_users.as_ref()),
                allow_anonymous_enrollment: checked(input.allow_anonymous_enrollment.as_ref()),
                banner_text: input.banner_text.as_deref().unwrap_or_default().trim().to_owned(),
            })
        }
        _ => Err(errors),
    }
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Enrollment window not found."))?;
    Ok(Redirect::to(settings_url(panel)).into_response())
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: WindowInput = request.parse()?;
    let window = clean(&panel, &input)?;
    let event_id = panel.event.id;
    let window_id = insert(event_id, window).await?;
    tracing::info!(
        event_id,
        window_id,
        user_id = panel.user_id,
        "enrollment window created"
    );
    inertia::flash("success", panel.t("Enrollment window created."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}

pub(crate) async fn update(
    Params((slug, window_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let owned = db::query!("SELECT COUNT(*) FROM enrollment_config WHERE id = {window_id} AND event_id = {event_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    if owned == 0 {
        return not_found(&panel);
    }
    let input: WindowInput = request.parse()?;
    if !save(event_id, window_id, clean(&panel, &input)?).await? {
        return not_found(&panel);
    }
    tracing::info!(
        event_id,
        window_id,
        user_id = panel.user_id,
        "enrollment window updated"
    );
    inertia::flash("success", panel.t("Enrollment window saved."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}

/// Deletes the window with its user and domain access rules, as Django's cascade does.
pub(crate) async fn destroy(
    Params((slug, window_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let deleted = delete(event_id, window_id).await?;
    if !deleted {
        return not_found(&panel);
    }
    tracing::info!(
        event_id,
        window_id,
        user_id = panel.user_id,
        "enrollment window deleted"
    );
    inertia::flash("success", panel.t("Enrollment window deleted."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}
