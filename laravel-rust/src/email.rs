//! Django's `EmailField` check, as far as a form ever meets it, in one place.

/// Django's `EmailField.max_length`, and the width of every address column.
pub(crate) const MAX_LENGTH: usize = 254;

/// Whether `address` is one a form may store: a local part without spaces or line breaks, a
/// dotted domain of letters, digits and hyphens, and no longer than the column that keeps it.
pub(crate) fn is_valid(address: &str) -> bool {
    let Some((local, domain)) = address.rsplit_once('@') else {
        return false;
    };
    address.chars().count() <= MAX_LENGTH
        && !local.is_empty()
        && !local.contains(|character: char| character.is_whitespace() || character.is_control() || character == '@')
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && domain
            .chars()
            .all(|character| character.is_alphanumeric() || character == '-' || character == '.')
}

#[cfg(test)]
mod tests {
    use super::is_valid;

    #[test]
    fn an_address_a_column_cannot_keep_or_a_header_cannot_carry_is_refused() {
        assert!(is_valid("player@example.com"));
        assert!(is_valid("józef.k+tag@poczta.example.pl"));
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
            long.as_str(),
        ] {
            assert!(!is_valid(address), "{address:?} is refused");
        }
    }
}
