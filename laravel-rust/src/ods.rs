//! Write a table of strings as an `OpenDocument` spreadsheet (Django's `ods.spreadsheet_bytes`).
//!
//! `OpenDocument` requires the first ZIP entry, `mimetype`, to be uncompressed.
//! Only the spreadsheet itself (`content.xml`) uses DEFLATE.

use std::io::Write;

const MIMETYPE: &str = "application/vnd.oasis.opendocument.spreadsheet";
const FALLBACK_SHEET_NAME: &str = "Sheet1";

/// XML 1.0 has no way to carry a control character other than tab, line feed and carriage
/// return, not even escaped: a reader refuses the whole file. They are dropped.
fn escape(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_control() || matches!(c, '\t' | '\n' | '\r'))
        .filter(|c| !matches!(c, '\u{FFFE}' | '\u{FFFF}'))
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// `LibreOffice` refuses `[]*?:/\` in a sheet name, and an empty name altogether.
fn sheet_name(title: &str) -> String {
    let kept: String = title.chars().filter(|c| !"[]*?:/\\".contains(*c)).collect();
    let kept = kept.trim();
    if kept.is_empty() {
        FALLBACK_SHEET_NAME.to_owned()
    } else {
        kept.to_owned()
    }
}

/// Every cell is a string cell with no formula, so a value starting with "=" reads back as
/// text; a newline becomes a line-break element, which a reader keeps.
fn content(rows: &[Vec<String>], sheet_title: &str) -> String {
    let mut body = String::new();
    for row in rows {
        body.push_str("<table:table-row>");
        for value in row {
            body.push_str("<table:table-cell office:value-type=\"string\"><text:p>");
            body.push_str(
                &value
                    .split('\n')
                    .map(escape)
                    .collect::<Vec<_>>()
                    .join("<text:line-break/>"),
            );
            body.push_str("</text:p></table:table-cell>");
        }
        body.push_str("</table:table-row>");
    }
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-content \
         xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" \
         xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\" \
         xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\" office:version=\"1.2\">\
         <office:body><office:spreadsheet><table:table table:name=\"{}\">{body}</table:table>\
         </office:spreadsheet></office:body></office:document-content>",
        escape(&sheet_name(sheet_title))
    )
}

const MANIFEST: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<manifest:manifest \
     xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.2\">\
     <manifest:file-entry manifest:full-path=\"/\" manifest:version=\"1.2\" \
     manifest:media-type=\"application/vnd.oasis.opendocument.spreadsheet\"/>\
     <manifest:file-entry manifest:full-path=\"content.xml\" manifest:media-type=\"text/xml\"/>\
     </manifest:manifest>";

fn u16_le(out: &mut Vec<u8>, value: usize) {
    out.extend_from_slice(&u16::try_from(value).unwrap_or(u16::MAX).to_le_bytes());
}

fn u32_le(out: &mut Vec<u8>, value: usize) {
    out.extend_from_slice(&u32::try_from(value).unwrap_or(u32::MAX).to_le_bytes());
}

/// A failed compression can safely fall back to storing the original bytes.
fn deflate(data: &[u8]) -> Option<Vec<u8>> {
    let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
    encoder.write_all(data).ok()?;
    encoder.finish().ok().filter(|bytes| bytes.len() < data.len())
}

/// A zip of spreadsheet entries, in the order given.
fn zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut directory = Vec::new();
    for (name, data) in entries {
        let mut crc = flate2::Crc::new();
        crc.update(data);
        let checksum = crc.sum().to_le_bytes();
        let offset = out.len();
        let compressed = if *name == "content.xml" { deflate(data) } else { None };
        let payload = compressed.as_deref().unwrap_or(data);
        let method = if compressed.is_some() { 8 } else { 0 };

        // Local and central headers share the version, method, sizes and checksum.
        out.extend_from_slice(b"PK\x03\x04");
        directory.extend_from_slice(b"PK\x01\x02\x14\x00");
        for header in [&mut out, &mut directory] {
            header.extend_from_slice(&[20, 0, 0, 0, method, 0, 0, 0, 0x21, 0]);
            header.extend_from_slice(&checksum);
            u32_le(header, payload.len());
            u32_le(header, data.len());
            u16_le(header, name.len());
            u16_le(header, 0);
        }
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(payload);

        // No file comment, disk number or file attributes.
        directory.extend_from_slice(&[0; 10]);
        u32_le(&mut directory, offset);
        directory.extend_from_slice(name.as_bytes());
    }
    let directory_offset = out.len();
    out.extend_from_slice(&directory);
    out.extend_from_slice(&[0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);
    u16_le(&mut out, entries.len());
    u16_le(&mut out, entries.len());
    u32_le(&mut out, directory.len());
    u32_le(&mut out, directory_offset);
    u16_le(&mut out, 0);
    out
}

/// The `.ods` bytes of `rows`, one sheet named after `sheet_title`.
#[must_use]
pub(crate) fn spreadsheet_bytes(rows: &[Vec<String>], sheet_title: &str) -> Vec<u8> {
    let content = content(rows, sheet_title);
    zip(&[
        ("mimetype", MIMETYPE.as_bytes()),
        ("META-INF/manifest.xml", MANIFEST.as_bytes()),
        ("content.xml", content.as_bytes()),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mimetype_entry_comes_first_and_uncompressed() {
        let bytes = spreadsheet_bytes(&[vec!["=1+1".to_owned()]], "Proposals");
        assert_eq!(&bytes[8..10], &[0, 0]);
        assert_eq!(&bytes[30..38], b"mimetype");
        assert_eq!(&bytes[38..38 + MIMETYPE.len()], MIMETYPE.as_bytes());
    }

    #[test]
    fn large_exports_deflate_the_spreadsheet_and_preserve_every_cell() {
        use std::io::Read;

        let rows: Vec<_> = (0..1000)
            .map(|i| vec![format!("Żółć {i} & <x>"), "=1+1\nline two".to_owned()])
            .collect();
        let xml = content(&rows, "Sheet");
        let bytes = spreadsheet_bytes(&rows, "Sheet");
        assert!(bytes.len() < xml.len() / 10, "repeated markup should compress well");

        let local = bytes
            .windows(41)
            .position(|header| header.starts_with(b"PK\x03\x04") && header.ends_with(b"content.xml"))
            .expect("content.xml local header");
        let entry = &bytes[local..];
        assert_eq!(&entry[8..10], &[8, 0]);
        let size = u32::from_le_bytes(entry[18..22].try_into().unwrap());
        let compressed = &entry[41..][..usize::try_from(size).unwrap()];
        let mut decoded = String::new();
        flate2::read::DeflateDecoder::new(compressed)
            .read_to_string(&mut decoded)
            .expect("a readable DEFLATE stream");
        assert_eq!(decoded, xml);

        // A ZIP reader starts at the central directory and follows its local file offsets.
        let end = bytes.len().saturating_sub(22);
        let trailer = &bytes[end..];
        assert_eq!(&trailer[..4], b"PK\x05\x06");
        let directory_offset = u32::from_le_bytes(trailer[16..20].try_into().unwrap());
        let mut directory = &bytes[usize::try_from(directory_offset).unwrap()..end];
        for name in ["mimetype", "META-INF/manifest.xml", "content.xml"] {
            assert_eq!(&directory[..4], b"PK\x01\x02");
            let offset = u32::from_le_bytes(directory[42..46].try_into().unwrap());
            let file = &bytes[usize::try_from(offset).unwrap()..];
            assert_eq!(&file[..4], b"PK\x03\x04");
            assert_eq!(&file[4..30], &directory[6..32]);
            directory = &directory[46..];
            assert!(directory.starts_with(name.as_bytes()), "directory entry for {name}");
            directory = &directory[name.len()..];
        }
        assert!(directory.is_empty(), "all directory records accounted for");
    }

    #[test]
    fn a_control_character_does_not_reach_the_file() {
        assert_eq!(escape("a\u{b}b\u{0}c\td <e>"), "abc\td &lt;e&gt;");
    }

    #[test]
    fn a_sheet_name_drops_what_libreoffice_refuses() {
        assert_eq!(sheet_name("a/b:c"), "abc");
        assert_eq!(sheet_name(" ?* "), FALLBACK_SHEET_NAME);
    }
}
