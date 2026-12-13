//! The database an integration test runs on: a SQLite file of its own, or, with
//! `TEST_POSTGRES_URL` set (`postgres://user:password@host/database`), a Postgres schema of its
//! own in that database. Either is built from Django's schema as its migrations make it on that
//! database (`tests/fixtures/schema.sql`, `tests/fixtures/schema.pg.sql`), then the server's own
//! migrations run on it (`app::schema::migrate`).
//!
//! This is the tests' one place that branches per database (`scripts/sqlite-only.sh`).

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use laravel::db::{self, Driver};

const SQLITE_SCHEMA: &str = include_str!("../fixtures/schema.sql");
const POSTGRES_SCHEMA: &str = include_str!("../fixtures/schema.pg.sql");

static DATABASES: AtomicUsize = AtomicUsize::new(0);

/// Where a test's app finds its database, and the folder its mail lands in (`MAIL_FILE_DIR`).
pub(crate) struct Database {
    pub(crate) connection: String,
    pub(crate) url: String,
    pub(crate) mail_dir: String,
}

fn postgres_url() -> Option<String> {
    std::env::var("TEST_POSTGRES_URL").ok().filter(|url| !url.is_empty())
}

fn scratch_of(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("zagrajmy-{name}"))
}

fn mail_dir_of(scratch: &std::path::Path) -> String {
    format!("{}-mail", scratch.display())
}

/// A fresh database for one test; `name` tells the test files apart. `options` go on a SQLite
/// URL (`journal_mode=wal` for requests that race); Postgres needs none.
pub(crate) fn database(name: &str, options: &str) -> Database {
    let name = format!(
        "{name}_{}_{}",
        std::process::id(),
        DATABASES.fetch_add(1, Ordering::Relaxed)
    )
    .replace('-', "_");
    let scratch = scratch_of(&name);
    // NOTE: files left by an earlier run with the same process id would carry its rows or mail.
    for suffix in ["", "-wal", "-shm"] {
        drop(std::fs::remove_file(format!("{}{suffix}", scratch.display())));
    }
    let mail_dir = mail_dir_of(&scratch);
    drop(std::fs::remove_dir_all(&mail_dir));
    match postgres_url() {
        Some(base) => {
            create_schema(&base, &name);
            let separator = if base.contains('?') { '&' } else { '?' };
            Database {
                connection: "pgsql".to_owned(),
                url: format!("{base}{separator}options=-c%20search_path%3D{name}"),
                mail_dir,
            }
        }
        None => Database {
            connection: "sqlite".to_owned(),
            url: format!("sqlite://{}?mode=rwc{options}", scratch.display()),
            mail_dir,
        },
    }
}

/// The test's own schema, made before its app boots.
fn create_schema(base: &str, schema: &str) {
    use db::sqlx::{Connection, Executor};
    // NOTE: the name comes from `database`: letters, digits and underscores.
    let sql = format!("DROP SCHEMA IF EXISTS {schema} CASCADE; CREATE SCHEMA {schema}");
    let base = base.to_owned();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("a runtime for the schema")
            .block_on(async {
                let mut connection = db::sqlx::PgConnection::connect(&base).await?;
                connection.execute(db::sqlx::AssertSqlSafe(sql)).await?;
                connection.close().await
            })
    })
    .join()
    .expect("the schema thread finishes")
    .expect("the test's schema is made");
}

/// The running test's mail folder, as [`database`] named it.
pub(crate) async fn mail_dir() -> laravel::Result<String> {
    let connection = db::default_connection()?;
    if connection.driver() == Driver::Postgres {
        let schema = connection
            .query("SELECT current_schema()")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        return Ok(mail_dir_of(&scratch_of(&schema)));
    }
    let file = connection
        .query("SELECT file FROM pragma_database_list WHERE name = 'main'")
        .scalar::<String>()
        .await?
        .unwrap_or_default();
    Ok(mail_dir_of(&PathBuf::from(file)))
}

/// Django's tables, no rows, then the server's own migrations.
pub(crate) async fn build_schema() -> laravel::Result<()> {
    let connection = db::default_connection()?;
    let schema = if connection.driver() == Driver::Postgres {
        POSTGRES_SCHEMA
    } else {
        SQLITE_SCHEMA
    };
    connection.query(schema).unprepared().await?;
    app::jobs::create_table().await?;
    drop(std::fs::remove_dir_all(mail_dir().await?));
    Ok(())
}
