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
    /// Polish text for an English msgid, as Django's gettext would give it.
    pub fn t(self, msgid: &str) -> String {
        match self {
            Locale::En => msgid.to_owned(),
            Locale::Pl => POLISH.messages.get(msgid).cloned().unwrap_or_else(|| msgid.to_owned()),
        }
    }
}
