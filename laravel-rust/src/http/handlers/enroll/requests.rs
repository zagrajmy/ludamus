//! What the form asks for, and why it may be refused before any lock is taken.

use std::collections::{HashMap, HashSet};

use laravel::db;

use crate::enrollment::{self as rules, Choice, Policy};
use crate::http::context::Locale;
use crate::http::handlers::enroll::page::{INCLUDE, Page, PersonRow};
use crate::http::shell::display_name;
use crate::seats::Id;

/// Where a refused request goes, and what it is told (Django's `RedirectError`).
pub(super) enum Refusal {
    NotFound,
    /// Django's `NO_ENROLLMENT_CONFIG`: a session off the agenda that the viewer is not on.
    NoConfig,
    NoWindow,
    InvalidParty,
    Nothing {
        quiet: bool,
    },
    SeatsShort {
        requested: i64,
        available: i64,
        /// The members fit and the guests do not.
        blame_guests: bool,
    },
    /// The guests box holds something other than a count from 0 to `MAX_GUESTS`, in the words
    /// of Django's `IntegerField`.
    InvalidGuests {
        message: &'static str,
        limit: i64,
    },
    PassesSpent {
        name: String,
        used: i64,
        allowed: i64,
    },
    /// A move the person's row does not offer, in the words of Django's `PersonChoiceField`.
    NotOffered {
        message: &'static str,
        name: String,
        value: String,
    },
}

impl Refusal {
    pub(super) fn message(&self, locale: Locale) -> (&'static str, String) {
        match self {
            Self::NotFound => ("error", locale.t("Session not found.")),
            Self::NoConfig | Self::NoWindow => {
                ("error", locale.t("No enrollment configuration is available for this session."))
            }
            Self::InvalidParty => ("error", locale.t("Choose one of your parties or enroll by yourself.")),
            Self::Nothing { quiet: true } => ("warning", locale.t("No changes.")),
            Self::Nothing { quiet: false } => ("warning", locale.t("Please select at least one user to enroll.")),
            Self::SeatsShort { requested, available, blame_guests } => (
                "error",
                locale
                    .t(if *blame_guests {
                        "Not enough spots available. {} spots requested, {} available. Bring fewer guests or use the waiting list for account holders."
                    } else {
                        "Not enough spots available. {} spots requested, {} available. Please use waiting list for some users."
                    })
                    .replacen("{}", &requested.to_string(), 1)
                    .replacen("{}", &available.to_string(), 1),
            ),
            Self::InvalidGuests { message, limit } => {
                ("error", locale.t(message).replace("%(limit_value)s", &limit.to_string()))
            }
            Self::PassesSpent { name, used, allowed } => (
                "error",
                locale
                    .t("%(name)s: Cannot enroll more users. You have already enrolled %(used)s out of %(allowed)s unique people (each person can enroll in multiple sessions). Only %(available)s slots remaining for new people.")
                    .replace("%(name)s", name)
                    .replace("%(used)s", &used.to_string())
                    .replace("%(allowed)s", &allowed.to_string())
                    .replace("%(available)s", &allowed.saturating_sub(*used).max(0).to_string()),
            ),
            Self::NotOffered { message, name, value } => (
                "error",
                locale.t(message).replace("%(user)s", name).replace("%(value)s", value),
            ),
        }
    }
}

/// Django's `PersonChoiceField.validate` for the footer's explicit moves: a move is taken only
/// when the person's row offers it, so what the windows, the waiting-list cap, a host's own
/// session or a member's own say rule out cannot be posted past the page.
pub(super) fn unoffered(page: &Page, submitted: &HashMap<i64, String>) -> Option<Refusal> {
    page.household
        .iter()
        .filter(|person| person.is_active)
        .find_map(|person| {
            let value = submitted.get(&person.id).filter(|value| !value.is_empty())?;
            let field = page.fields.get(&person.id);
            let choice = Choice::parse(value);
            if choice.is_some_and(|choice| field.is_some_and(|field| field.choices.contains(&choice))) {
                return None;
            }
            let help = field.map(|field| field.help);
            let message = match (choice, help) {
                (Some(Choice::Enroll | Choice::Waitlist), Some(rules::Help::SessionHost)) => {
                    "%(user)s runs this session and cannot take a seat in it"
                }
                (Some(Choice::Enroll), Some(rules::Help::EmailRequired)) => {
                    "%(user)s cannot enroll: email address required"
                }
                (Some(Choice::Enroll), Some(rules::Help::AccessRequired)) => {
                    "%(user)s cannot enroll: enrollment access permission required"
                }
                (Some(Choice::Enroll), _) => "%(user)s cannot enroll: enrollment not available",
                _ => "Invalid choice for %(user)s: %(value)s",
            };
            Some(Refusal::NotOffered {
                message,
                name: person.name.clone(),
                value: value.clone(),
            })
        })
}

/// Django's `_desired_requests` (the page's include boxes) or `_explicit_requests` (the footer).
pub(super) fn requests(page: &Page, submitted: &HashMap<i64, String>, desired: bool) -> Vec<(i64, Choice)> {
    if !desired {
        return page
            .household
            .iter()
            .filter(|person| person.is_active)
            .filter_map(|person| {
                submitted
                    .get(&person.id)
                    .and_then(|value| Choice::parse(value))
                    .map(|c| (person.id, c))
            })
            .collect();
    }
    let mut cancels = Vec::new();
    let mut wants_in: Vec<(i64, &[Choice])> = Vec::new();
    let mut freed: i64 = 0;
    for person in page.household.iter().filter(|person| person.is_active) {
        let Some(field) = page.fields.get(&person.id) else {
            continue;
        };
        let choices = field.choices.as_slice();
        let status = page.statuses.get(&person.id).map(String::as_str);
        let currently_in = matches!(status, Some("confirmed" | "waiting" | "offered"));
        if submitted.get(&person.id).map(String::as_str) == Some(INCLUDE) {
            if currently_in || page.conflicted.contains(&person.id) {
                continue;
            }
            if choices
                .iter()
                .any(|choice| matches!(choice, Choice::Enroll | Choice::Waitlist))
            {
                wants_in.push((person.id, choices));
            }
        } else if currently_in && choices.contains(&Choice::Cancel) {
            cancels.push((person.id, Choice::Cancel));
            freed = freed.saturating_add(i64::from(matches!(status, Some("confirmed" | "offered"))));
        }
    }
    let policy = Policy::for_actor(&page.windows, page.actor_configured);
    let available = policy.available_slots(page.session.participants_limit, page.enrolled.saturating_sub(freed));
    cancels.extend(rules::route(available, &wants_in));
    cancels
}

/// Django's `_allowance` payers: the viewer and the companions they sponsor. A real party
/// member's seat spends that member's own passes, never the viewer's.
pub(super) fn payers(page: &Page) -> impl Iterator<Item = &PersonRow> {
    page.household
        .iter()
        .filter(|person| !page.members.contains_key(&person.id))
}

/// Django's `_allowance`: who would spend a pass, if the seating window asks for passes.
pub(super) fn newcomers<'a>(page: &'a Page, submitted: &HashMap<i64, String>) -> Option<Vec<&'a PersonRow>> {
    if !Policy::for_actor(&page.windows, page.actor_configured).requires_slot_allowance() {
        return None;
    }
    let fresh: Vec<&PersonRow> = payers(page)
        .filter(|person| match submitted.get(&person.id).map(String::as_str) {
            Some("enroll") => true,
            Some(INCLUDE) => !page.statuses.contains_key(&person.id),
            _ => false,
        })
        .collect();
    (!fresh.is_empty()).then_some(fresh)
}

/// Django's `can_enroll_users`: a pass covers one distinct person seated anywhere in the event.
pub(super) async fn allowance_refusal(
    page: &Page,
    submitted: &HashMap<i64, String>,
) -> laravel::Result<Option<Refusal>> {
    let Some(fresh) = newcomers(page, submitted) else {
        return Ok(None);
    };
    let (event_id, payers) = (
        page.session.event_id,
        payers(page).map(|person| person.id).collect::<Vec<_>>(),
    );
    let seated: Vec<i64> = db::query!(
        "SELECT DISTINCT p.user_id AS id FROM session_participant p JOIN session s ON s.id = p.session_id
          WHERE s.event_id = {event_id} AND p.status IN ('confirmed', 'offered')
            AND p.user_id IN ({...payers})"
    )
    .select_as::<Id>()
    .await?
    .into_iter()
    .map(|row| row.id)
    .collect::<Vec<i64>>();
    let used = i64::try_from(seated.len()).unwrap_or(i64::MAX);
    let wanted: HashSet<i64> = seated.into_iter().chain(fresh.iter().map(|person| person.id)).collect();
    if i64::try_from(wanted.len()).unwrap_or(i64::MAX) <= page.passes {
        return Ok(None);
    }
    let Some(first) = fresh.first() else {
        return Ok(None);
    };
    Ok(Some(Refusal::PassesSpent {
        name: display_name(&first.name, &first.email),
        used,
        allowed: page.passes,
    }))
}
