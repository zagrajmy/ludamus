//! Django's `EmailField` check, as far as a form ever meets it, in one place.

/// Django's `EmailField.max_length`, and the width of every address column.
pub(crate) const MAX_LENGTH: usize = 254;

const LABEL_MAX_LENGTH: usize = 63;

/// Whether `address` is one a form may store: Django's `EmailValidator`, without the two forms no
/// mail provider delivers to, a quoted local part and a bare IP address, and no longer than the
/// column that keeps it. The local part is plain ASCII, so it cannot carry the comma, bracket or
/// quote that would make one recipient into two in a mail header.
pub(crate) fn is_valid(address: &str) -> bool {
    let Some((local, domain)) = address.rsplit_once('@') else {
        return false;
    };
    let mut labels = domain.split('.').rev();
    address.chars().count() <= MAX_LENGTH
        && local.split('.').all(is_atom)
        && labels.next().is_some_and(is_top_level)
        && labels.next().is_some_and(is_label)
        && labels.all(is_label)
}

/// A run of the characters RFC 5322 allows between the dots of a local part.
fn is_atom(text: &str) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-!#$%&'*+/=?^_`{}|~".contains(character))
}

/// Django counts everything from U+00A1 to U+FFFF as a letter of a domain name.
fn is_letter(character: char) -> bool {
    character.is_ascii_alphabetic() || ('\u{a1}'..='\u{ffff}').contains(&character)
}

fn is_label(text: &str) -> bool {
    (1..=LABEL_MAX_LENGTH).contains(&text.chars().count())
        && !text.starts_with('-')
        && !text.ends_with('-')
        && text
            .chars()
            .all(|character| is_letter(character) || character.is_ascii_digit() || character == '-')
}

fn is_top_level(text: &str) -> bool {
    let punycode = text.get(..4).is_some_and(|prefix| prefix.eq_ignore_ascii_case("xn--"));
    is_label(text)
        && text.chars().count() > 1
        && (punycode || !text.contains(|character: char| character.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::is_valid;

    #[test]
    fn an_address_a_column_cannot_keep_or_a_header_cannot_carry_is_refused() {
        assert!(is_valid("player@example.com"));
        assert!(is_valid("jozef.k+tag@poczta.żółw.pl"));
        let long = format!("{}@example.com", "a".repeat(250));
        for address in [
            "",
            "player",
            "@example.com",
            "player@example",
            "player@.example.com",
            "player@example.com.",
            "pla yer@example.com",
            "player@exa mple.com",
            "player\n@example.com",
            "a@b@example.com",
            "józef@example.com",
            "one@example.com,two@example.com",
            "one,two@example.com",
            "<player>@example.com",
            "player.@example.com",
            "play..er@example.com",
            "player@exam..ple.com",
            "player@-example.com",
            "player@example.c",
            "player@example.123",
            long.as_str(),
        ] {
            assert!(!is_valid(address), "{address:?} is refused");
        }
    }
}
