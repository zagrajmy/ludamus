//! RFC 5545 text, as the calendar downloads and the invitation mails both write it.

use laravel::time::Timestamp;

const MAX_LINE_OCTETS: usize = 75;

pub(crate) fn utc(at: Timestamp) -> String {
    at.strftime("%Y%m%dT%H%M%SZ").to_string()
}

pub(crate) fn escape(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace('\n', "\\n")
}

/// RFC 5545 folds content lines at 75 octets; continuations start with a space.
pub(crate) fn fold(line: &str) -> String {
    let mut chunks: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut limit = MAX_LINE_OCTETS;
    for character in line.chars() {
        if current.len().saturating_add(character.len_utf8()) > limit {
            chunks.push(std::mem::take(&mut current));
            limit = MAX_LINE_OCTETS.saturating_sub(1);
        }
        current.push(character);
    }
    chunks.push(current);
    chunks.join("\r\n ")
}
