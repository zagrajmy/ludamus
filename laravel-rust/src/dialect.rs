//! What SQLite and Postgres spell differently, in one place (README, Postgres).
//!
//! The rest of the app writes SQL both databases run; `scripts/sqlite-only.sh` keeps it so and
//! skips this module, where the two spellings sit side by side.

use std::borrow::Cow;

use laravel::db::{self, Driver, Value};

/// Whether the default connection is Postgres.
#[must_use]
pub(crate) fn on_postgres() -> bool {
    db::default_connection().is_ok_and(|connection| connection.driver() == Driver::Postgres)
}

/// Ids for `IN ({...ids})`, which the query macro refuses empty: an empty list becomes `[0]`,
/// an id no row has, since Django's ids count from 1.
#[must_use]
pub(crate) fn id_list<'a>(ids: impl IntoIterator<Item = &'a i64>) -> Vec<i64> {
    let ids: Vec<i64> = ids.into_iter().copied().collect();
    if ids.is_empty() { vec![0] } else { ids }
}

/// A new value for a Django `UUIDField`, such as the user's `privacy_revision`: Django keeps one as
/// 32 hex digits on SQLite and as a `uuid` on Postgres, which takes no text parameter.
#[derive(Debug)]
pub(crate) struct DjangoUuid(laravel::str::Uuid);

impl DjangoUuid {
    #[must_use]
    pub(crate) fn random() -> Self {
        Self(laravel::str::uuid())
    }
}

impl<'a> From<&'a DjangoUuid> for Value<'a> {
    fn from(uuid: &'a DjangoUuid) -> Self {
        if on_postgres() {
            Value::Uuid(Some(uuid.0))
        } else {
            Value::Text(Some(Cow::Owned(uuid.0.simple().to_string())))
        }
    }
}

impl<'a> From<&&'a DjangoUuid> for Value<'a> {
    fn from(uuid: &&'a DjangoUuid) -> Self {
        <Value<'a> as From<&'a DjangoUuid>>::from(uuid)
    }
}
