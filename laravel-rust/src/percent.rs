//! Percent-encoding as Python's `urllib.parse` writes it, and as form data reads it.

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};

const COMPONENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');
const PATH: &AsciiSet = &COMPONENT.remove(b'/');
const PLUS: &AsciiSet = &COMPONENT.remove(b' ');

/// `quote(value, safe="")`: only the unreserved characters stay.
pub(crate) fn component(value: &str) -> String {
    utf8_percent_encode(value, COMPONENT).to_string()
}

/// `quote(value)`, which Django's `urlencode` filter calls: `/` stays too.
pub(crate) fn path(value: &str) -> String {
    utf8_percent_encode(value, PATH).to_string()
}

/// `quote_plus`, which `urlencode` calls: a space becomes `+`.
pub(crate) fn plus(value: &str) -> String {
    utf8_percent_encode(value, PLUS).to_string().replace(' ', "+")
}

/// `unquote_plus`: `+` is a space, and an escape that is no escape stays as it is.
pub(crate) fn decode(value: &str) -> String {
    percent_decode_str(&value.replace('+', " "))
        .decode_utf8_lossy()
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_quoting_keeps_what_pythons_keeps() {
        assert_eq!(component("Form Responses 1!1:1"), "Form%20Responses%201%211%3A1");
        assert_eq!(component("a/b~c"), "a%2Fb~c");
        assert_eq!(path("/dom kultury/ż"), "/dom%20kultury/%C5%BC");
        assert_eq!(plus("a b+c/d"), "a+b%2Bc%2Fd");
    }

    #[test]
    fn decoding_reads_form_data() {
        assert_eq!(decode("a+b%2Bc%C5%BC"), "a b+cż");
        assert_eq!(decode("100% %zz"), "100% %zz");
    }
}
