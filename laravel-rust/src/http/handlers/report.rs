//! The notice of illegal content anyone can send (Django's `report.py`, DSA Art. 16): the
//! form, and on a valid one a moderation case with its notice row, the staff alert and the
//! reporter's receipt. Name and email may be left out only for a report of a danger to a
//! child.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::shell::{set_title, shell};
use crate::moderation_mail::{self, CATEGORIES, STAFF_EMAIL, StaffAlert, URGENT_CATEGORIES};

const URL_MAX_LENGTH: usize = 2048;
const EXPLANATION_MAX_LENGTH: usize = 5000;
const NAME_MAX_LENGTH: usize = 255;
const ANONYMOUS_CATEGORIES: [&str; 2] = URGENT_CATEGORIES;

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ReportCategory")]
pub(crate) struct Category {
    value: &'static str,
    label: String,
}

#[laravel::query]
pub(crate) struct ReportQuery {
    url: Option<String>,
    sent: Option<String>,
}

fn sent_reference(value: &str) -> Option<&str> {
    let digits = value.strip_prefix("Z-")?;
    (!digits.is_empty() && digits.len() <= 12 && digits.bytes().all(|byte| byte.is_ascii_digit())).then_some(value)
}

pub(crate) async fn show(Query(query): Query<ReportQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let sent = query.sent.as_deref().and_then(sent_reference).map(str::to_owned);
    let url: String = query.url.unwrap_or_default().chars().take(URL_MAX_LENGTH).collect();
    let categories: Vec<Category> = CATEGORIES
        .iter()
        .map(|value| Category {
            value,
            label: moderation_mail::category_label(context.locale, value),
        })
        .collect();
    set_title(&context, &context.locale.t("Report illegal content"), false);
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Report",
        props! { shell, sent, url, categories, staffEmail => STAFF_EMAIL },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct ReportInput {
    url: Option<String>,
    category: Option<String>,
    explanation: Option<String>,
    reporter_name: Option<String>,
    reporter_email: Option<String>,
    good_faith: Option<String>,
}

/// Django's `URLField(assume_scheme="https")`, loosely: a host and an optional path.
fn clean_url(value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() || value.contains(char::is_whitespace) || value.chars().count() > URL_MAX_LENGTH {
        return None;
    }
    let full = if value.starts_with("http://") || value.starts_with("https://") {
        value.to_owned()
    } else {
        format!("https://{value}")
    };
    let host = full.split("://").nth(1)?.split(['/', '?', '#']).next()?;
    (!host.is_empty()).then_some(full)
}

fn looks_like_email(value: &str) -> bool {
    value
        .split_once('@')
        .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.') && !domain.starts_with('.'))
}

struct Cleaned {
    url: String,
    category: &'static str,
    explanation: String,
    name: String,
    email: String,
}

fn clean(context: &Context, input: ReportInput) -> Result<Cleaned, InvalidInput> {
    let t = |msgid: &str| context.locale.t(msgid);
    let mut errors = InvalidInput::new();
    let url = clean_url(input.url.as_deref().unwrap_or_default());
    if url.is_none() {
        errors.add("url", t("Enter a valid URL."));
    }
    let category = input
        .category
        .as_deref()
        .and_then(|value| CATEGORIES.iter().find(|key| **key == value))
        .copied();
    if category.is_none() {
        errors.add("category", t("This field is required."));
    }
    let explanation = input.explanation.unwrap_or_default().trim().to_owned();
    if explanation.is_empty() {
        errors.add("explanation", t("This field is required."));
    } else if explanation.chars().count() > EXPLANATION_MAX_LENGTH {
        errors.add("explanation", t("Ensure this value has at most 5000 characters."));
    }
    let name = input.reporter_name.unwrap_or_default().trim().to_owned();
    if name.chars().count() > NAME_MAX_LENGTH {
        errors.add("reporter_name", t("Ensure this value has at most 255 characters."));
    }
    let email = input.reporter_email.unwrap_or_default().trim().to_owned();
    if !email.is_empty() && !looks_like_email(&email) {
        errors.add("reporter_email", t("Enter a valid email address."));
    }
    if input.good_faith.is_none_or(|value| value.is_empty()) {
        errors.add("good_faith", t("This field is required."));
    }
    let (Some(url), Some(category)) = (url, category) else {
        return Err(errors);
    };
    if !errors.is_empty() {
        return Err(errors);
    }
    if !ANONYMOUS_CATEGORIES.contains(&category) && (name.is_empty() || email.is_empty()) {
        if name.is_empty() {
            errors.add("reporter_name", t("Enter your name."));
        }
        if email.is_empty() {
            errors.add("reporter_email", t("Enter your email."));
        }
        return Err(errors);
    }
    Ok(Cleaned {
        url,
        category,
        explanation,
        name,
        email,
    })
}

/// Django's `ContentNoticeService.submit`: the case and its notice in one transaction.
pub(crate) async fn store(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let input: ReportInput = request.parse()?;
    let notice = match clean(&context, input) {
        Ok(notice) => notice,
        Err(errors) => return Err(errors.into()),
    };
    let now = context.now_stored();
    let reporter_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let sphere_id = context.sphere.id;
    let language = match context.locale {
        Locale::En => "en",
        Locale::Pl => "pl",
    };
    let Cleaned {
        url,
        category,
        explanation,
        name,
        email,
    } = notice;
    let case_id = write::transaction(async |tx| {
        let case_id = db::query!(
            tx,
            "INSERT INTO moderation_case (created_at, status) VALUES ({now}, 'open') RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        let notice_id = db::query!(
            tx,
            "INSERT INTO content_notice (url, category, explanation, reporter_name, reporter_email, language,
                   status, decision, ground, legal_provision, decision_text, created_at, reporter_id,
                   sphere_id, case_id)
             VALUES ({url}, {category}, {explanation}, {name}, {email}, {language}, 'open', '', '', '', '',
                   {now}, {reporter_id}, {sphere_id}, {case_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        moderation_mail::alert_staff(StaffAlert {
            case_id,
            record_id: notice_id,
            category: Some(category),
            location: &url,
            explanation: &explanation,
            root_domain: &context.root_sphere.domain,
        })
        .await?;
        // TODO: Django caps receipts to one address per day (`_may_receipt`), since anyone
        // may type someone else's address; that counter is not ported.
        if !email.is_empty() {
            moderation_mail::send_receipt(case_id, &email, language, category).await?;
        }
        Ok(case_id)
    })
    .await?;
    tracing::info!(
        case = %format!("Z-{case_id}"),
        category,
        urgent = ANONYMOUS_CATEGORIES.contains(&category),
        anonymous = email.is_empty(),
        sphere_id,
        "content notice received"
    );
    Ok(Redirect::to(format!("/report/?sent=Z-{case_id}")).into_response())
}
