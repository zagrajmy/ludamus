//! Django's `custom_404` recovery (`error_views.py`, `url_recovery.py`): an event link that a
//! chat or social autolinker swallowed a trailing dot, paren or emoji into.

use laravel::http::Redirect;
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::event::public_event;

const fn slug_character(character: char) -> bool {
    character.is_ascii_alphanumeric() || matches!(character, '_' | '-')
}

/// Django's `strip_trailing_junk`: the path with the run of non-slug characters cut from the end
/// of its last segment, which goes when nothing else is left; `None` when it ends clean.
#[must_use]
pub(crate) fn strip_trailing_junk(path: &str) -> Option<String> {
    let mut segments: Vec<&str> = path.split('/').filter(|segment| !segment.is_empty()).collect();
    let last = segments.pop()?;
    let cleaned = last.trim_end_matches(|character| !slug_character(character));
    if cleaned == last {
        return None;
    }
    if !cleaned.is_empty() {
        segments.push(cleaned);
    }
    Some(if segments.is_empty() {
        "/".to_owned()
    } else {
        format!("/{}/", segments.join("/"))
    })
}

/// The slug of a path Django's `web:chronology:event` route answers.
fn event_slug(path: &str) -> Option<&str> {
    let slug = path.strip_prefix("/event/")?.strip_suffix('/')?;
    (!slug.is_empty() && slug.chars().all(slug_character)).then_some(slug)
}

/// A junk-tailed link to an event the visitor may see moves to its clean address for good; to a
/// missing or unpublished one, to the feed with the same word for both, as Django's does.
pub(crate) async fn recover(request: &Request) -> laravel::Result<Option<Response>> {
    if !matches!(request.method().as_str(), "GET" | "HEAD") {
        return Ok(None);
    }
    let path = percent_encoding::percent_decode_str(request.uri().path()).decode_utf8_lossy();
    let Some(cleaned) = strip_trailing_junk(&path) else {
        return Ok(None);
    };
    let Some(slug) = event_slug(&cleaned) else {
        return Ok(None);
    };
    let context = Context::load(request).await?;
    if public_event(&context, slug).await?.is_some() {
        return Ok(Some(
            Redirect::to(format!("/event/{slug}/")).permanent().into_response(),
        ));
    }
    laravel::inertia::flash("warning", context.locale.t("That event isn't available."))?;
    Ok(Some(Redirect::to("/".to_owned()).into_response()))
}
