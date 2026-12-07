//! Django's `gates/uploads.py`: the size, format, pixel and SVG checks every stored image
//! passes, and `unique_upload_to`, which names the stored file.

use std::path::PathBuf;

const MAX_IMAGE_SIZE: usize = 8 * 1024 * 1024;
/// SAFETY: a small file can still decode to a huge bitmap, so the pixel count is capped too.
const MAX_IMAGE_PIXELS: u64 = 24_000_000;
const SVG_FORBIDDEN_TAGS: [&str; 2] = ["script", "foreignobject"];
const RASTER_FORMAT_ERROR: &str = "Unsupported image format. Use JPG, PNG, WebP, or AVIF.";
const LOGO_FORMAT_ERROR: &str = "Unsupported image format. Use JPG, PNG, WebP, AVIF, or SVG.";
pub(crate) const SVG_ERROR: &str = "Invalid or unsafe SVG file.";
const UPLOAD_SUFFIXES: [&str; 6] = ["jpg", "jpeg", "png", "webp", "avif", "svg"];

fn take<const N: usize>(bytes: &[u8], at: usize) -> Option<[u8; N]> {
    bytes.get(at..at.checked_add(N)?)?.try_into().ok()
}

fn be_u16(bytes: &[u8], at: usize) -> Option<u64> {
    Some(u64::from(u16::from_be_bytes(take(bytes, at)?)))
}

fn be_u32(bytes: &[u8], at: usize) -> Option<u64> {
    Some(u64::from(u32::from_be_bytes(take(bytes, at)?)))
}

fn le_u24(bytes: &[u8], at: usize) -> Option<u64> {
    let [low, middle, high] = take::<3>(bytes, at)?;
    Some(u64::from(low) | u64::from(middle) << 8 | u64::from(high) << 16)
}

fn le_u14(bytes: &[u8], at: usize) -> Option<u64> {
    Some(u64::from(u16::from_le_bytes(take(bytes, at)?) & 0x3fff))
}

fn png_size(bytes: &[u8]) -> Option<(u64, u64)> {
    bytes
        .starts_with(b"\x89PNG\r\n\x1a\n")
        .then(|| Some((be_u32(bytes, 16)?, be_u32(bytes, 20)?)))?
}

/// The frame header of a baseline or progressive JPEG, found by walking its segments.
fn jpeg_size(bytes: &[u8]) -> Option<(u64, u64)> {
    if !bytes.starts_with(&[0xff, 0xd8]) {
        return None;
    }
    let mut at = 2_usize;
    loop {
        if *bytes.get(at)? != 0xff {
            return None;
        }
        let marker = *bytes.get(at.checked_add(1)?)?;
        let length = usize::try_from(be_u16(bytes, at.checked_add(2)?)?).ok()?;
        if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
            let height = be_u16(bytes, at.checked_add(5)?)?;
            let width = be_u16(bytes, at.checked_add(7)?)?;
            return Some((width, height));
        }
        at = at.checked_add(2)?.checked_add(length)?;
    }
}

fn webp_size(bytes: &[u8]) -> Option<(u64, u64)> {
    if !(bytes.starts_with(b"RIFF") && bytes.get(8..12)? == b"WEBP") {
        return None;
    }
    match bytes.get(12..16)? {
        b"VP8 " => Some((le_u14(bytes, 26)?, le_u14(bytes, 28)?)),
        b"VP8L" => {
            let packed = u32::from_le_bytes(take(bytes, 21)?);
            Some((
                u64::from(packed & 0x3fff).checked_add(1)?,
                u64::from((packed >> 14) & 0x3fff).checked_add(1)?,
            ))
        }
        b"VP8X" => Some((le_u24(bytes, 24)?.checked_add(1)?, le_u24(bytes, 27)?.checked_add(1)?)),
        _ => None,
    }
}

/// An AVIF's `ftyp` brand, and the image size its `ispe` property states.
fn avif_size(bytes: &[u8]) -> Option<(u64, u64)> {
    let brand = bytes.get(4..12)?;
    if !(brand == b"ftypavif" || brand == b"ftypavis") {
        return None;
    }
    let at = bytes.windows(4).position(|window| window == b"ispe")?;
    Some((be_u32(bytes, at.checked_add(8)?)?, be_u32(bytes, at.checked_add(12)?)?))
}

/// Pillow's verdict on an upload: one of the allowed formats at a size it can open.
fn raster_size(bytes: &[u8]) -> Option<(u64, u64)> {
    png_size(bytes)
        .or_else(|| jpeg_size(bytes))
        .or_else(|| webp_size(bytes))
        .or_else(|| avif_size(bytes))
}

fn check_raster(bytes: &[u8], format_error: &'static str) -> Result<(), &'static str> {
    let (width, height) = raster_size(bytes).ok_or(format_error)?;
    if width.saturating_mul(height) > MAX_IMAGE_PIXELS {
        return Err("Image dimensions are too large.");
    }
    Ok(())
}

/// Django's `validate_uploaded_raster`: an event cover or a session cover.
pub(crate) fn check_image(bytes: &[u8]) -> Result<(), &'static str> {
    if bytes.len() > MAX_IMAGE_SIZE {
        return Err("Image too large. Maximum size is 8 MB.");
    }
    check_raster(bytes, RASTER_FORMAT_ERROR)
}

fn svg_attribute_is_safe(attribute: &roxmltree::Attribute<'_, '_>) -> bool {
    let unspaced: String = attribute.value().split_whitespace().collect();
    !attribute.name().to_lowercase().starts_with("on") && !unspaced.to_lowercase().contains("javascript:")
}

/// Django's `_validate_uploaded_svg`, on the parsed tree: the root is `svg`; no `script`
/// or `foreignObject` in any namespace; no `on*` attribute; no `javascript:` in a value
/// once whitespace is gone.
fn check_svg(bytes: &[u8]) -> Result<(), &'static str> {
    let text = std::str::from_utf8(bytes).ok().ok_or(SVG_ERROR)?;
    // SAFETY: Django parses with `resolve_entities=False`. roxmltree expands the entities a
    // DOCTYPE declares, so a document declaring any is refused before it is parsed.
    if text.contains("<!ENTITY") {
        return Err(SVG_ERROR);
    }
    let options = roxmltree::ParsingOptions {
        allow_dtd: true,
        ..roxmltree::ParsingOptions::default()
    };
    let document = roxmltree::Document::parse_with_options(text, options)
        .ok()
        .ok_or(SVG_ERROR)?;
    let root = document.root_element();
    if !root.tag_name().name().eq_ignore_ascii_case("svg") {
        return Err(SVG_ERROR);
    }
    let safe = root.descendants().filter(roxmltree::Node::is_element).all(|element| {
        let tag = element.tag_name().name().to_lowercase();
        !SVG_FORBIDDEN_TAGS.contains(&tag.as_str())
            && element.attributes().all(|attribute| svg_attribute_is_safe(&attribute))
    });
    if safe { Ok(()) } else { Err(SVG_ERROR) }
}

/// Django's `validate_uploaded_logo`: a raster image, or an SVG that passes `check_svg`.
pub(crate) fn check_logo(bytes: &[u8]) -> Result<(), &'static str> {
    if bytes.len() > MAX_IMAGE_SIZE {
        return Err("Image too large. Maximum size is 8 MB.");
    }
    let head = bytes.get(..64).unwrap_or(bytes);
    let trimmed = head.strip_prefix(b"\xef\xbb\xbf").unwrap_or(head).trim_ascii_start();
    if trimmed.starts_with(b"<") {
        return check_svg(bytes);
    }
    check_raster(bytes, LOGO_FORMAT_ERROR)
}

pub(crate) fn media_root() -> PathBuf {
    std::env::var_os("MEDIA_ROOT").map_or_else(|| PathBuf::from("../src/ludamus/media"), PathBuf::from)
}

/// Django's `unique_upload_to`: `<model>s/<uuid hex><suffix>`, the suffix kept only when
/// it is one an upload may carry.
pub(crate) fn store(folder: &str, client_name: &str, bytes: &[u8]) -> laravel::Result<String> {
    let suffix = std::path::Path::new(client_name)
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|extension| UPLOAD_SUFFIXES.contains(&extension.as_str()))
        .map_or_default(|extension| format!(".{extension}"));
    let name = format!("{folder}/{}{suffix}", laravel::str::uuid().simple());
    let path = media_root().join(&name);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            tracing::error!(%error, path = %parent.display(), "upload folder not created");
            laravel::abort(500)
        })?;
    }
    std::fs::write(&path, bytes).map_err(|error| {
        tracing::error!(%error, path = %path.display(), "upload not written");
        laravel::abort(500)
    })?;
    Ok(name)
}
