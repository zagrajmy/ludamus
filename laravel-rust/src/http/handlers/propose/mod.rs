//! Django's proposal wizard (`event/propose.py` and `mills/propose/wizard.py`): category,
//! your information, when you could host, the session, review, then one submit that writes
//! the session, its host, answers, times and tracks in one transaction.
//!
//! Django swaps each step in over HTMX and keeps the half-finished proposal in its session.
//! Here every step is a plain form POST that stores the answers in the framework's session and
//! redirects back to the wizard page, which renders the step the POST settled on (flashed for
//! that one request). A visit without that flash starts the wizard over, as Django's GET does.

mod cover;
mod offers;
mod props;
mod submit;
mod wizard;

use laravel::prelude::*;
use serde_json::{Map, Value, json};

use crate::http::handlers::propose::cover::{delete_cover, stash_cover};
use crate::http::handlers::propose::props::render;
use crate::http::handlers::propose::wizard::{
    Category, Shown, State, Track, Wizard, propose_url, read_state, refuse, refused, show_step, step, write_state,
};
use crate::propose_form::{self as form, Errors, Input, OrgField, answered, check_fields};

pub(crate) use cover::CoverInput;
pub(crate) use offers::{DAY_PARTS, Offer, offers, part_window, programme_day};
pub(crate) use submit::{submit, unique_slug};

// ---- the routes ----------------------------------------------------------------------------

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let wizard = match Wizard::load(&request, &slug).await? {
        Ok(wizard) => wizard,
        Err(response) => return Ok(response),
    };
    let shown: Option<Shown> = request.session()?.get("propose_shown");
    let (shown, state) = if let Some(shown) = shown {
        (shown, read_state(&request, &slug)?)
    } else {
        // A fresh visit starts over, its stashed cover with it; one category is picked for
        // the proposer.
        delete_cover(&mut read_state(&request, &slug)?).await;
        let state = State {
            category_id: wizard.category.as_ref().map(|category| category.id),
            ..State::default()
        };
        (step(""), state)
    };
    render(wizard, &request, shown, state).await
}

async fn begin(request: &Request, slug: &str) -> laravel::Result<Result<(Wizard, State, Input), Response>> {
    let wizard = match Wizard::load(request, slug).await? {
        Ok(wizard) => wizard,
        Err(response) => return Ok(Err(response)),
    };
    let input: Input = request.parse()?;
    let state = read_state(request, slug)?;
    Ok(Ok((wizard, state, input)))
}

fn is_back(input: &Input) -> bool {
    !form::text(input, "back").is_empty()
}

pub(crate) async fn category(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("category")));
    }
    let picked = form::text(&input, "category_id");
    if picked.is_empty() {
        let errors = Errors::from([("category_id".to_owned(), vec!["Please select a category.".to_owned()])]);
        return show_step(&request, &slug, &refused("category", input, errors));
    }
    let Some(category) = picked
        .parse::<i64>()
        .ok()
        .and_then(|id| wizard.categories.iter().find(|category| category.id == id))
    else {
        return refuse(&wizard.context, "Invalid category.", propose_url(&slug));
    };
    if state.category_id != Some(category.id) {
        // Personal details are per event, so a change of kind keeps them.
        state = State {
            category_id: Some(category.id),
            personal_data: state.personal_data,
            contact_email: state.contact_email,
            ..State::default()
        };
        crate::note!(event = %slug, category = category.id, "proposal category picked");
    }
    write_state(&request, &slug, &state)?;
    let mut chosen = wizard;
    chosen.category = chosen
        .categories
        .iter()
        .find(|known| Some(known.id) == state.category_id)
        .cloned();
    show_step(&request, &slug, &step(chosen.after("category")))
}

pub(crate) async fn personal(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("personal")));
    }
    let mut errors = Errors::new();
    let answers = check_fields("personal", &wizard.personal, &input, &mut errors);
    let email = form::text(&input, "contact_email");
    if email.is_empty() {
        errors.insert("contact_email".to_owned(), vec![form::REQUIRED.to_owned()]);
    } else if !form::is_email(&email) {
        errors.insert(
            "contact_email".to_owned(),
            vec!["Enter a valid email address.".to_owned()],
        );
    }
    if !errors.is_empty() {
        return show_step(&request, &slug, &refused("personal", input, errors));
    }
    state.personal_data = answers.into_iter().filter(|(_, value)| answered(value)).collect();
    state.contact_email = Some(email);
    write_state(&request, &slug, &state)?;
    show_step(&request, &slug, &step(wizard.after("personal")))
}

pub(crate) async fn days_step(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (mut wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if let Err(message) = wizard.pick(&state) {
        return refuse(&wizard.context, message, propose_url(&slug));
    }
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("days")));
    }
    let picked: Vec<String> = form::values(&input, "availability")
        .into_iter()
        .filter(|value| wizard.offers.iter().any(|offer| &offer.value == value))
        .collect();
    if picked.is_empty() {
        let errors = Errors::from([(
            "availability".to_owned(),
            vec!["Pick at least one time you could host.".to_owned()],
        )]);
        return show_step(&request, &slug, &refused("days", input, errors));
    }
    state.availability = picked;
    write_state(&request, &slug, &state)?;
    show_step(&request, &slug, &step(wizard.after("days")))
}

/// The seats typed, kept even when out of the category's range, and what is wrong with them.
fn checked_seats(category: Option<&Category>, input: &Input) -> (Option<i64>, Option<String>) {
    let (min_limit, max_limit) = category.map_or((0, 0), |category| {
        (category.min_participants_limit, category.max_participants_limit)
    });
    match form::seats(&form::text(input, "participants_limit")) {
        Err(message) => (None, Some(message.to_owned())),
        Ok(None) if min_limit > 0 => (None, Some(form::REQUIRED.to_owned())),
        Ok(None) => (None, None),
        Ok(Some(seats)) => {
            let floor = min_limit.max(0);
            let error = if seats < floor {
                Some(format!("Ensure this value is greater than or equal to {floor}."))
            } else if max_limit > 0 && seats > max_limit {
                Some(format!("Ensure this value is less than or equal to {max_limit}."))
            } else if seats > 2_147_483_647 {
                Some("Ensure this value is less than or equal to 2147483647.".to_owned())
            } else {
                None
            };
            (Some(seats), error)
        }
    }
}

/// Django's `min_age` field: blank, or a whole number from 0 to 80.
fn checked_min_age(input: &Input) -> Result<Option<i64>, &'static str> {
    let age = form::text(input, "min_age");
    if age.is_empty() {
        return Ok(None);
    }
    match age.parse::<i64>() {
        Err(_) => Err("Enter a whole number."),
        Ok(age) if age < 0 => Err("Ensure this value is greater than or equal to 0."),
        Ok(age) if age > 80 => Err("Ensure this value is less than or equal to 80."),
        Ok(age) => Ok(Some(age)),
    }
}

fn check_details(
    wizard: &Wizard,
    fields: &[OrgField],
    tracks: &[Track],
    input: &Input,
) -> (Map<String, Value>, Vec<i64>, Errors) {
    let mut errors = Errors::new();
    let mut data: Map<String, Value> = check_fields("session", fields, input, &mut errors)
        .into_iter()
        .collect();
    for (key, limit) in [("title", 255), ("facilitator_name", 255), ("description", 0)] {
        let typed = form::text(input, key);
        if typed.is_empty() {
            errors.insert(key.to_owned(), vec![form::REQUIRED.to_owned()]);
        } else if limit > 0 && typed.chars().count() > limit {
            errors.insert(
                key.to_owned(),
                vec![format!(
                    "Ensure this value has at most {limit} characters (it has {}).",
                    typed.chars().count()
                )],
            );
        }
        data.insert(key.to_owned(), json!(typed));
    }
    let (seats, seats_error) = checked_seats(wizard.category.as_ref(), input);
    if let Some(seats) = seats {
        data.insert("participants_limit".to_owned(), json!(seats));
    }
    if let Some(message) = seats_error {
        errors.insert("participants_limit".to_owned(), vec![message]);
    }
    match checked_min_age(input) {
        Ok(Some(age)) => drop(data.insert("min_age".to_owned(), json!(age))),
        Ok(None) => {}
        Err(message) => drop(errors.insert("min_age".to_owned(), vec![message.to_owned()])),
    }
    let durations = wizard.category.as_ref().map_or_default(Category::durations);
    if !durations.is_empty() {
        let duration = form::text(input, "duration");
        if duration.is_empty() {
            errors.insert("duration".to_owned(), vec![form::REQUIRED.to_owned()]);
        } else if !durations.iter().any(|(known, _)| *known == duration) {
            errors.insert(
                "duration".to_owned(),
                vec![format!(
                    "Select a valid choice. {duration} is not one of the available choices."
                )],
            );
        }
        data.insert("duration".to_owned(), json!(duration));
    }
    let track_ids: Vec<i64> = form::values(input, "track_pks")
        .iter()
        .filter_map(|id| id.parse().ok())
        .filter(|id| tracks.iter().any(|track| track.id == *id))
        .collect();
    if !tracks.is_empty() && track_ids.is_empty() {
        errors.insert(
            "track_pks".to_owned(),
            vec!["Please select at least one track.".to_owned()],
        );
    }
    (
        data.into_iter().filter(|(_, value)| answered(value)).collect(),
        track_ids,
        errors,
    )
}

pub(crate) async fn details(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (mut wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if let Err(message) = wizard.pick(&state) {
        return refuse(&wizard.context, message, propose_url(&slug));
    }
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("details")));
    }
    let fields = wizard.session_fields().await?;
    let tracks = wizard.tracks().await?;
    let (data, track_ids, mut errors) = check_details(&wizard, &fields, &tracks, &input);
    let cover: CoverInput = request.parse()?;
    match cover.cover_image {
        Some(file) => match stash_cover(&mut state, &file).await? {
            Ok(()) => write_state(&request, &slug, &state)?,
            Err(problem) => {
                errors.insert("cover_image".to_owned(), vec![problem.to_owned()]);
            }
        },
        None if cover.cover_image_clear.is_some_and(|flag| !flag.is_empty()) => {
            delete_cover(&mut state).await;
            write_state(&request, &slug, &state)?;
        }
        None => {}
    }
    if !errors.is_empty() {
        crate::note!(event = %slug, fields = ?errors.keys().collect::<Vec<_>>(), "proposal details refused");
        return show_step(&request, &slug, &refused("details", input, errors));
    }
    state.session_data = data;
    state.track_pks = track_ids;
    write_state(&request, &slug, &state)?;
    show_step(&request, &slug, &step(wizard.after("details")))
}

pub(crate) async fn review(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let input: Input = request.parse()?;
    let to = if is_back(&input) { "details" } else { "review" };
    show_step(&request, &slug, &step(to))
}
