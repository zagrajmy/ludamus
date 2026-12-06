//! Django's `MEDIA_URL`: uploaded covers and images, read from Django's `MEDIA_ROOT`.

use std::path::{Component, Path, PathBuf};

use laravel::http::header;
use laravel::prelude::*;

fn media_root() -> PathBuf {
    std::env::var_os("MEDIA_ROOT").map_or_else(|| PathBuf::from("../src/ludamus/media"), PathBuf::from)
}

fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("webp") => "image/webp",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        _ => "application/octet-stream",
    }
}

pub(crate) async fn show(Params(path): Params<String>) -> laravel::Result<Response> {
    let relative = Path::new(&path);
    // SAFETY: only plain names below MEDIA_ROOT; `..`, roots and prefixes would escape it.
    if !relative
        .components()
        .all(|component| matches!(component, Component::Normal(_)))
    {
        return Err(laravel::abort(404));
    }
    let file = media_root().join(relative);
    let Ok(bytes) = std::fs::read(&file) else {
        return Err(laravel::abort(404));
    };
    Ok((
        [
            (header::CONTENT_TYPE, content_type(&file)),
            (header::CACHE_CONTROL, "public, max-age=3600"),
        ],
        bytes,
    )
        .into_response())
}
