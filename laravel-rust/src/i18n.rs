use std::collections::HashMap;
use std::sync::LazyLock;

use serde::Deserialize;

use crate::http::context::Locale;

/// The pruned Polish catalog `scripts/catalog.mjs` writes; the pages read the same file.
/// Relative to the working directory, which the deployment docs require to be the app's.
const CATALOG: &str = "resources/js/i18n/pl.json";

#[derive(Default, Deserialize)]
struct Catalog {
    messages: HashMap<String, String>,
    #[serde(default)]
    plurals: HashMap<String, Vec<String>>,
}

/// Polish has four plural forms; the catalog's Plural-Forms header picks them this way.
pub(crate) fn polish_form(n: u64) -> usize {
    let (tens, hundreds) = (n % 10, n % 100);
    if n == 1 {
        0
    } else if (2..=4).contains(&tens) && !(12..=14).contains(&hundreds) {
        1
    } else if tens <= 1 || (5..=9).contains(&tens) || (12..=14).contains(&hundreds) {
        2
    } else {
        3
    }
}

static POLISH: LazyLock<Catalog> = LazyLock::new(|| {
    let path = std::path::Path::new(CATALOG);
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|error| {
            tracing::error!(%error, path = %path.display(), "the Polish catalog is not valid JSON");
            Catalog::default()
        }),
        Err(error) => {
            tracing::error!(%error, path = %path.display(), "the Polish catalog is missing; run `npm run catalog`");
            Catalog::default()
        }
    }
});

impl Locale {
    /// The language an account keeps (`user.language`). An account with none on record
    /// reads English, as in Django: one nobody knows anything about is likelier to read it.
    #[must_use]
    pub(crate) fn of(language: &str) -> Self {
        if language == "pl" { Self::Pl } else { Self::En }
    }

    /// Polish text for an English msgid, as Django's gettext would give it.
    #[must_use]
    pub(crate) fn t(self, msgid: &str) -> String {
        match self {
            Self::En => msgid.to_owned(),
            Self::Pl => POLISH.messages.get(msgid).cloned().unwrap_or_else(|| msgid.to_owned()),
        }
    }

    /// Django's `ngettext`: the form for `count`, before any `{name}` is filled in.
    #[must_use]
    pub(crate) fn n(self, singular: &str, plural: &str, count: u64) -> String {
        let english = if count == 1 { singular } else { plural };
        match self {
            Self::En => english.to_owned(),
            Self::Pl => POLISH
                .plurals
                .get(singular)
                .and_then(|forms| forms.get(polish_form(count)))
                .cloned()
                .unwrap_or_else(|| english.to_owned()),
        }
    }
}
