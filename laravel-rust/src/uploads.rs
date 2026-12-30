//! Django's `gates/uploads.py`: the size, format, pixel and SVG checks every stored image
//! passes, and `unique_upload_to`, which names the stored file.

use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use laravel::config::Section;
use laravel::http::UploadedFile;
use laravel::validation::InvalidInput;

use crate::gcs::Bucket;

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
    let headed = bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.get(12..16) == Some(b"IHDR");
    headed.then(|| Some((be_u32(bytes, 16)?, be_u32(bytes, 20)?)))?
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

/// Whether the XML declaration, if any, leaves the encoding UTF-8. libxml2 decodes by the
/// declared encoding, so a UTF-8 file declaring UTF-16 is not well-formed for Django;
/// roxmltree reads text already decoded and ignores the declaration. Any declared encoding
/// but UTF-8 is refused, which is stricter than Django for single-byte ones.
fn declares_utf8(text: &str) -> bool {
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(declaration) = body.strip_prefix("<?xml").and_then(|rest| rest.split_once("?>")) else {
        return true;
    };
    let Some((_, after)) = declaration.0.split_once("encoding") else {
        return true;
    };
    let value = after.trim_start().trim_start_matches('=').trim_start();
    let name = value.get(1..).and_then(|quoted| quoted.split(['"', '\'']).next());
    name.is_some_and(|name| name.eq_ignore_ascii_case("utf-8"))
}

/// Django's `_validate_uploaded_svg`, on the parsed tree: the root is `svg`; no `script`
/// or `foreignObject` in any namespace; no `on*` attribute; no `javascript:` in a value
/// once whitespace is gone.
fn check_svg(bytes: &[u8]) -> Result<(), &'static str> {
    let text = std::str::from_utf8(bytes).ok().ok_or(SVG_ERROR)?;
    // SAFETY: Django parses with `resolve_entities=False`. roxmltree expands the entities a
    // DOCTYPE declares, so a document declaring any is refused before it is parsed.
    if text.contains("<!ENTITY") || !declares_utf8(text) {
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

/// A check's refusal in the reader's language. Spelled out so the catalog picks each one up.
pub(crate) fn problem(locale: crate::http::context::Locale, problem: &str) -> String {
    match problem {
        RASTER_FORMAT_ERROR => locale.t("Unsupported image format. Use JPG, PNG, WebP, or AVIF."),
        LOGO_FORMAT_ERROR => locale.t("Unsupported image format. Use JPG, PNG, WebP, AVIF, or SVG."),
        SVG_ERROR => locale.t("Invalid or unsafe SVG file."),
        "Image dimensions are too large." => locale.t("Image dimensions are too large."),
        "Image too large. Maximum size is 8 MB." => locale.t("Image too large. Maximum size is 8 MB."),
        "Upload a valid image. The file you uploaded was either not an image or a corrupted image." => {
            locale.t("Upload a valid image. The file you uploaded was either not an image or a corrupted image.")
        }
        other => locale.t(other),
    }
}

/// The file to store for one upload field: a checked upload, `""` to remove the stored
/// one, or `None` to keep it. A form that already failed stores nothing: the check still
/// runs, so its refusal shows beside the others.
pub(crate) async fn file_change(
    locale: crate::http::context::Locale,
    errors: &mut InvalidInput,
    (field, folder): (&str, &str),
    upload: (Option<&UploadedFile>, bool),
    check: fn(&[u8]) -> Result<(), &'static str>,
) -> laravel::Result<Option<(String, String)>> {
    let (file, clear) = upload;
    if let Some(file) = file {
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, field, "upload unreadable");
            laravel::abort(400)
        })?;
        if let Err(refusal) = check(&bytes) {
            errors.add(field, problem(locale, refusal));
            return Ok(None);
        }
        if !errors.is_empty() {
            return Ok(None);
        }
        let name = file.client_name().chars().take(255).collect::<String>();
        return Ok(Some((store(folder, &name, &bytes).await?, name)));
    }
    Ok(clear.then(|| (String::new(), String::new())))
}

/// Django's media settings: `MEDIA_ROOT` on disk, or the bucket the three `GS_` settings name.
#[derive(Clone, Section)]
pub(crate) struct MediaSettings {
    #[env("MEDIA_ROOT")]
    root: String,
    #[env("GS_BUCKET_NAME")]
    bucket: String,
    #[env("GS_CREDENTIALS_JSON")]
    credentials: String,
    #[env("GS_LOCATION")]
    location: String,
    #[env("STORAGE_EMULATOR_HOST")]
    emulator: String,
}

/// The bucket last read, beside the settings that named it.
struct KeptBucket {
    named: [String; 4],
    bucket: Option<Bucket>,
}

static BUCKET: Mutex<Option<KeptBucket>> = Mutex::new(None);

/// Django's `STORAGES["default"]`: GCS when all three `GS_` settings are set, else the disk.
fn bucket() -> laravel::Result<Option<Bucket>> {
    let config = laravel::config();
    let settings = config.section::<MediaSettings>();
    if settings.bucket.trim().is_empty() {
        return Ok(None);
    }
    let named = [
        settings.bucket.clone(),
        settings.credentials.clone(),
        settings.location.clone(),
        settings.emulator.clone(),
    ];
    // Every image URL asks for the bucket; reading the service-account key each time parses
    // an RSA key. The settings name the bucket, so the last one read is kept beside them.
    let known = BUCKET
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_ref()
        .filter(|kept| kept.named == named)
        .map(|kept| kept.bucket.clone());
    if let Some(bucket) = known {
        return Ok(bucket);
    }
    let [name, credentials, location, emulator] = &named;
    let bucket = Bucket::from_settings(name, credentials, location, emulator).map_err(laravel::Error::msg)?;
    *BUCKET.lock().unwrap_or_else(PoisonError::into_inner) = Some(KeptBucket {
        named,
        bucket: bucket.clone(),
    });
    Ok(bucket)
}

pub(crate) fn media_root() -> PathBuf {
    let root = laravel::config().section::<MediaSettings>().root.clone();
    if root.is_empty() {
        PathBuf::from("../src/ludamus/media")
    } else {
        PathBuf::from(root)
    }
}

/// `FieldFile.url`: `/media/<name>` on disk, the object's public URL on GCS.
#[must_use]
pub fn url(stored: &str) -> String {
    match bucket() {
        Ok(Some(bucket)) => bucket.url(stored),
        Ok(None) | Err(_) => format!("/media/{stored}"),
    }
}

/// Whether a stored file may still be there: on disk it is looked at, a bucket is not asked.
#[must_use]
pub(crate) fn may_exist(stored: &str) -> bool {
    match bucket() {
        Ok(Some(_)) => true,
        Ok(None) | Err(_) => media_root().join(stored).is_file(),
    }
}

/// A stored file's bytes, or `None` when it is gone.
///
/// # Errors
///
/// Returns why the bucket did not answer.
pub async fn read(stored: &str) -> laravel::Result<Option<Vec<u8>>> {
    if let Some(bucket) = bucket()? {
        return bucket.get(stored).await;
    }
    Ok(std::fs::read(media_root().join(stored)).ok())
}

/// Removes a stored file, logging rather than failing when it cannot, as the callers did on disk.
pub async fn delete(stored: &str) {
    let removed = match bucket() {
        Ok(Some(bucket)) => bucket.delete(stored).await,
        Ok(None) => {
            std::fs::remove_file(media_root().join(stored)).map_err(|error| laravel::Error::msg(error.to_string()))
        }
        Err(error) => Err(error),
    };
    if let Err(error) = removed {
        tracing::warn!(%error, path = stored, "stored file not deleted");
    }
}

/// Django's `save_replacing_files`: a new or cleared picture strands the file the row named
/// before, so it goes once the write is committed. `replacement` is the stored path and name
/// written, `None` when the row kept its file.
pub(crate) async fn delete_replaced(before: &str, replacement: Option<&(String, String)>) {
    if replacement.is_some_and(|(path, _)| !before.is_empty() && path != before) {
        delete(before).await;
    }
}

/// Removes a stored file for good; one that is already gone is removed. A name that is not a
/// plain path below the media folder is refused, whatever a row was made to say.
///
/// # Errors
///
/// Returns why the disk or the bucket kept the file, so a job can try again.
pub(crate) async fn remove(stored: &str) -> laravel::Result<()> {
    let plain = !stored.is_empty()
        && std::path::Path::new(stored)
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)));
    if !plain {
        tracing::warn!(path = stored, "stored name is not a media path: left alone");
        return Ok(());
    }
    if let Some(bucket) = bucket()? {
        return bucket.delete(stored).await;
    }
    match std::fs::remove_file(media_root().join(stored)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(laravel::Error::msg(format!("{stored} not removed: {error}"))),
    }
}

/// Django's `unique_upload_to`: `<model>s/<uuid hex><suffix>`, the suffix kept only when
/// it is one an upload may carry; written where `STORAGES["default"]` keeps media.
///
/// # Errors
///
/// Answers 500 when the file could not be written to the disk or the bucket.
pub async fn store(folder: &str, client_name: &str, bytes: &[u8]) -> laravel::Result<String> {
    let suffix = std::path::Path::new(client_name)
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|extension| UPLOAD_SUFFIXES.contains(&extension.as_str()))
        .map_or_default(|extension| format!(".{extension}"));
    let name = format!("{folder}/{}{suffix}", laravel::str::uuid().simple());
    if let Some(bucket) = bucket()? {
        bucket.put(&name, bytes.to_vec()).await.map_err(|error| {
            tracing::error!(%error, path = name, "upload not written to the bucket");
            laravel::abort(500)
        })?;
        return Ok(name);
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    const LOGO: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#123"/></svg>"##;
    const XLINK: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">"#;
    const BILLION_LAUGHS: &str = r#"<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><text>&b;</text></svg>"#;

    fn with_child(child: &str) -> String {
        LOGO.replace("</svg>", &format!("{child}</svg>"))
    }

    fn with_rect_attribute(attribute: &str) -> String {
        LOGO.replacen("<rect ", &format!("<rect{attribute} "), 1)
    }

    fn linked(body: &str) -> String {
        format!("{XLINK}{body}</svg>")
    }

    fn unsafe_logos() -> Vec<(&'static str, String)> {
        vec![
            ("a script element", with_child("<script>alert(1)</script>")),
            ("an onload attribute", with_rect_attribute(r#" onload="alert(1)""#)),
            ("a script URL in an href", linked(r#"<a href="javascript:alert(1)"><rect/></a>"#)),
            ("a decimal reference for the j", linked(r#"<a href="&#106;avascript:alert(1)"/>"#)),
            ("a hex reference for the j", linked(r#"<a href="&#x6A;avascript:alert(1)"/>"#)),
            ("a zero-padded decimal reference", linked(r#"<a href="&#0000106;avascript:alert(1)"/>"#)),
            ("a zero-padded hex reference", linked(r#"<a xlink:href="&#x00006a;avascript:alert(1)"/>"#)),
            ("a reference for the colon", linked(r#"<a href="javascript&#58;alert(1)"/>"#)),
            ("a tab reference inside the scheme", linked(r#"<a href="java&#9;script:alert(1)"/>"#)),
            ("a newline reference inside the scheme", linked(r#"<a href="java&#x0A;script:alert(1)"/>"#)),
            ("a literal tab inside the scheme", linked("<a href=\"java\tscript:alert(1)\"/>")),
            ("a no-break space inside the scheme", linked(r#"<a href="java&#160;script:alert(1)"/>"#)),
            ("an upper-case scheme", linked(r#"<a href="JaVaScRiPt:alert(1)"/>"#)),
            ("an on* attribute after a newline", with_rect_attribute("\nonclick=\"alert(1)\"")),
            ("an on* attribute after a tab", with_rect_attribute("\tonmouseover=\"alert(1)\"")),
            ("an upper-case on* attribute", with_rect_attribute(r#" ONLOAD="alert(1)""#)),
            ("a namespaced on* attribute", linked(r#"<rect xlink:onclick="alert(1)"/>"#)),
            (
                "a namespaced script",
                r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>"#.to_owned(),
            ),
            ("a foreignObject", with_child("<foreignObject><div/></foreignObject>")),
            (
                "a namespaced foreignObject",
                r#"<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:foreignObject/></svg:svg>"#.to_owned(),
            ),
            ("an entity declaration", BILLION_LAUGHS.to_owned()),
            ("an undeclared entity", with_child("<text>&nbsp;</text>")),
            ("a root that is not svg", r#"<not-svg xmlns="http://www.w3.org/2000/svg"/>"#.to_owned()),
            ("a root svg nested in html", "<html><svg/></html>".to_owned()),
            ("an unclosed tag", LOGO.replace("/></svg>", "")),
            ("two roots", format!("{LOGO}<svg/>")),
            ("a mismatched end tag", r#"<svg xmlns="http://www.w3.org/2000/svg"><g></a></svg>"#.to_owned()),
            ("text after the root", format!("{LOGO}junk")),
            (
                "a duplicate attribute",
                r#"<svg xmlns="http://www.w3.org/2000/svg" width="1" width="2"/>"#.to_owned(),
            ),
            ("an unbound prefix", r#"<svg xmlns="http://www.w3.org/2000/svg"><x:rect/></svg>"#.to_owned()),
            ("a bare ampersand", with_child("<text>a & b</text>")),
            ("a reference to a forbidden character", with_child("<text>&#0;</text>")),
            ("a declaration after whitespace", format!(r#" <?xml version="1.0"?>{LOGO}"#)),
            ("a UTF-16 encoding declaration", format!(r#"<?xml version="1.0" encoding="UTF-16"?>{LOGO}"#)),
        ]
    }

    fn harmless_logos() -> Vec<(&'static str, String)> {
        vec![
            ("a plain logo", LOGO.to_owned()),
            ("a logo with a byte order mark", format!("\u{feff}{LOGO}")),
            (
                "a declaration, comment and doctype",
                format!(
                    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n<!-- brand -->\n<!DOCTYPE svg PUBLIC \"-//W3C//DTD SVG 1.1//EN\" \"http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd\">\n{LOGO}\n"
                ),
            ),
            (
                "references in text",
                with_child("<text>A&#160;B &amp; C&#xA0;&lt;3</text>"),
            ),
            (
                "a local xlink:href",
                linked(r##"<defs><path id="p" d="M0 0"/></defs><use xlink:href="#p"/>"##),
            ),
            (
                "a prefixed svg root",
                r#"<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:rect/></s:svg>"#.to_owned(),
            ),
            (
                "a style CDATA section",
                with_child("<style><![CDATA[rect { fill: red; }]]></style>"),
            ),
        ]
    }

    fn utf16le(text: &str, bom: bool) -> Vec<u8> {
        let units = text.encode_utf16().flat_map(u16::to_le_bytes);
        if bom {
            [0xff, 0xfe].into_iter().chain(units).collect()
        } else {
            units.collect()
        }
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(height.to_be_bytes());
        bytes.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
        bytes
    }

    #[test]
    fn every_svg_the_node_table_calls_unsafe_is_refused() {
        for (name, text) in unsafe_logos() {
            assert_eq!(check_logo(text.as_bytes()), Err(SVG_ERROR), "{name} was accepted");
        }
    }

    #[test]
    fn every_svg_the_node_table_calls_harmless_is_accepted() {
        for (name, text) in harmless_logos() {
            assert_eq!(check_logo(text.as_bytes()), Ok(()), "{name} was refused");
        }
    }

    /// Stricter than Django, which parses with `resolve_entities=False` and so accepts a
    /// declaration nothing expands; Node refuses it too. Refusing more is safe.
    #[test]
    fn an_entity_declaration_is_refused_even_when_harmless() {
        let declared = r#"<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>"#;
        assert_eq!(
            check_logo(declared.as_bytes()),
            Err(SVG_ERROR),
            "a declared entity passed"
        );
    }

    #[test]
    fn utf16_is_refused_with_or_without_a_byte_order_mark() {
        assert_eq!(
            check_logo(&utf16le(LOGO, true)),
            Err(LOGO_FORMAT_ERROR),
            "a BOM-led UTF-16 file is not sniffed as SVG, as in Django"
        );
        assert_eq!(
            check_logo(&utf16le(LOGO, false)),
            Err(SVG_ERROR),
            "UTF-16 without a BOM passed"
        );
    }

    #[test]
    fn bytes_that_are_not_utf8_are_refused() {
        let bytes = with_child("<text>\u{e9}</text>").replace('\u{e9}', "X").into_bytes();
        let latin1: Vec<u8> = bytes
            .into_iter()
            .map(|byte| if byte == b'X' { 0xe9 } else { byte })
            .collect();
        assert_eq!(check_logo(&latin1), Err(SVG_ERROR), "a Latin-1 byte passed");
    }

    #[test]
    fn a_png_and_its_dimensions_pass_by_signature() {
        assert_eq!(check_image(&png(1200, 630)), Ok(()), "a cover-sized PNG was refused");
        assert_eq!(check_logo(&png(64, 64)), Ok(()), "a PNG logo was refused");
    }

    #[test]
    fn a_gif_is_refused_whatever_it_is_named() {
        let gif = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";
        assert_eq!(check_image(gif), Err(RASTER_FORMAT_ERROR), "a GIF cover passed");
        assert_eq!(check_logo(gif), Err(LOGO_FORMAT_ERROR), "a GIF logo passed");
    }

    #[test]
    fn content_decides_not_the_name() {
        assert_eq!(
            check_image(LOGO.as_bytes()),
            Err(RASTER_FORMAT_ERROR),
            "an SVG passed as a cover"
        );
        let script = with_child("<script>alert(1)</script>");
        assert_eq!(
            check_logo(script.as_bytes()),
            Err(SVG_ERROR),
            "a scripted SVG passed as a logo"
        );
    }

    #[test]
    fn one_byte_over_eight_megabytes_is_refused_before_the_format() {
        let mut oversize = png(10, 10);
        oversize.resize(MAX_IMAGE_SIZE + 1, 0);
        let too_large = Err("Image too large. Maximum size is 8 MB.");
        assert_eq!(check_image(&oversize), too_large, "an oversize cover passed");
        assert_eq!(check_logo(&oversize), too_large, "an oversize logo passed");
        oversize.truncate(MAX_IMAGE_SIZE);
        assert_eq!(check_image(&oversize), Ok(()), "exactly 8 MB was refused");
    }

    #[test]
    fn a_header_that_claims_too_many_pixels_is_refused() {
        let bomb = Err("Image dimensions are too large.");
        assert_eq!(check_image(&png(30_000, 30_000)), bomb, "a pixel-bomb PNG passed");
        assert_eq!(check_logo(&png(6_000, 4_001)), bomb, "a PNG just over the cap passed");
        assert_eq!(check_image(&png(6_000, 4_000)), Ok(()), "a PNG at the cap was refused");
    }

    #[test]
    fn a_truncated_or_headless_png_is_refused() {
        let whole = png(10, 10);
        assert_eq!(
            check_image(&whole[..20]),
            Err(RASTER_FORMAT_ERROR),
            "a PNG cut inside IHDR passed"
        );
        assert_eq!(
            check_image(&whole[..8]),
            Err(RASTER_FORMAT_ERROR),
            "a bare PNG signature passed"
        );
        let mut headless = whole;
        headless[12..16].copy_from_slice(b"tEXt");
        assert_eq!(
            check_image(&headless),
            Err(RASTER_FORMAT_ERROR),
            "a PNG without IHDR passed"
        );
    }
}
