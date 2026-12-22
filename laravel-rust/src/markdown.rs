//! Django's `render_markdown`: comrak, then nh3's allow-list. nh3 is ammonia, so
//! both halves are the same engines Django calls through Python bindings.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

const TAGS: [&str; 22] = [
    "a",
    "abbr",
    "b",
    "blockquote",
    "br",
    "code",
    "del",
    "em",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "i",
    "li",
    "ol",
    "p",
    "pre",
    "strong",
    "ul",
];

/// Stands in for a lone `~`, which Polish uses for "about" and ranges; GFM would strike it.
const TILDE_STAND_IN: char = '\u{e000}';
const TILDE_STAND_IN_IN_URL: &str = "%EE%80%80";

static CLEANER: LazyLock<ammonia::Builder<'static>> = LazyLock::new(|| {
    let mut builder = ammonia::Builder::default();
    builder
        .tags(HashSet::from(TAGS))
        .tag_attributes(HashMap::from([
            ("a", HashSet::from(["href", "title"])),
            ("abbr", HashSet::from(["title"])),
        ]))
        .generic_attributes(HashSet::new());
    builder
});

fn hide_lone_tildes(text: &str) -> String {
    let characters: Vec<char> = text.chars().collect();
    characters
        .iter()
        .enumerate()
        .map(|(index, &character)| {
            let previous = index.checked_sub(1).and_then(|at| characters.get(at)).copied();
            let next = index.checked_add(1).and_then(|at| characters.get(at)).copied();
            let lone = character == '~' && !matches!(previous, Some('~' | '\\')) && next != Some('~');
            if lone { TILDE_STAND_IN } else { character }
        })
        .collect()
}

pub(crate) fn to_html(text: &str) -> String {
    let mut options = comrak::Options::default();
    options.extension.autolink = true;
    options.extension.strikethrough = true;
    options.render.hardbreaks = true;
    // SAFETY: raw HTML passes through comrak on purpose; ammonia below is the only sanitiser.
    options.render.r#unsafe = true;
    let rendered = comrak::markdown_to_html(&hide_lone_tildes(text), &options)
        .replace(TILDE_STAND_IN, "~")
        .replace(TILDE_STAND_IN_IN_URL, "~");
    CLEANER.clean(&rendered).to_string()
}

/// The text a card shows from a Markdown description: rendered, then tags stripped.
#[must_use]
pub(crate) fn to_plain_text(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let mut plain = String::new();
    let mut in_tag = false;
    for character in to_html(text).chars() {
        match character {
            '<' => in_tag = true,
            '>' => in_tag = false,
            other if !in_tag => plain.push(other),
            _ => {}
        }
    }
    plain
        .replace("&#39;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
        .trim()
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scripts_do_not_survive() {
        assert_eq!(to_html("hi <script>alert(1)</script>"), "<p>hi </p>\n");
    }

    #[test]
    fn a_lone_tilde_is_not_strikethrough() {
        assert_eq!(to_html("~20 osób, ~~gone~~"), "<p>~20 osób, <del>gone</del></p>\n");
    }
}
