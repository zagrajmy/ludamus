//! The database an integration test runs on: a SQLite file of its own, or, with
//! `TEST_POSTGRES_URL` set (`postgres://user:password@host/database`), a Postgres schema of its
//! own in that database. Either is built from Django's schema as its migrations make it on that
//! database (`tests/fixtures/schema.sql`, `tests/fixtures/schema.pg.sql`), then the server's own
//! migrations run on it (`app::schema::migrate`).
//!
//! This is the tests' one place that branches per database (`scripts/sqlite-only.sh`).

use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use laravel::db::{self, Driver};

const SQLITE_SCHEMA: &str = include_str!("../fixtures/schema.sql");
const POSTGRES_SCHEMA: &str = include_str!("../fixtures/schema.pg.sql");

static DATABASES: AtomicUsize = AtomicUsize::new(0);

thread_local! {
    /// The databases made on this thread. libtest runs each test on its own thread, so they go
    /// when the test's thread ends.
    // NOTE: the framework keeps an application's container alive after the test drops it, so a
    // guard bound there is never dropped.
    static SCRATCH: RefCell<Vec<Scratch>> = const { RefCell::new(Vec::new()) };
}

/// What one test database leaves behind: its SQLite files or Postgres schema, and its mail.
struct Scratch {
    path: PathBuf,
    postgres: Option<(String, String)>,
}

impl Scratch {
    fn remove_files(&self) {
        let path = self.path.display();
        for suffix in ["", "-wal", "-shm", "-journal"] {
            drop(std::fs::remove_file(format!("{path}{suffix}")));
        }
        drop(std::fs::remove_dir_all(mail_dir_of(&self.path)));
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        self.remove_files();
        if let Some((base, schema)) = self.postgres.take() {
            run_on_postgres(base, format!("DROP SCHEMA IF EXISTS {schema} CASCADE"))
                .unwrap_or_else(|error| tracing::warn!(schema, error, "the test schema stays"));
        }
    }
}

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
    let scratch = Scratch {
        path: scratch_of(&name),
        postgres: postgres_url().map(|base| (base, name.clone())),
    };
    // NOTE: files left by an earlier run with the same process id would carry its rows or mail.
    scratch.remove_files();
    let mail_dir = mail_dir_of(&scratch.path);
    let path = scratch.path.clone();
    let postgres = scratch.postgres.clone();
    SCRATCH.with_borrow_mut(|databases| databases.push(scratch));
    match postgres {
        Some((base, _)) => {
            // NOTE: the name comes from above: letters, digits and underscores.
            run_on_postgres(
                base.clone(),
                format!("DROP SCHEMA IF EXISTS {name} CASCADE; CREATE SCHEMA {name}"),
            )
            .expect("the test's schema is made");
            let separator = if base.contains('?') { '&' } else { '?' };
            Database {
                connection: "pgsql".to_owned(),
                url: format!("{base}{separator}options=-c%20search_path%3D{name}"),
                mail_dir,
            }
        }
        None => Database {
            connection: "sqlite".to_owned(),
            url: format!("sqlite://{}?mode=rwc{options}", path.display()),
            mail_dir,
        },
    }
}

/// Runs `sql` on the Postgres database at `base`, from a thread of its own so that it works both
/// before a test's runtime starts and after it ends.
fn run_on_postgres(base: String, sql: String) -> Result<(), String> {
    use db::sqlx::{Connection, Executor};
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|error| error.to_string())?;
        runtime
            .block_on(async {
                let mut connection = db::sqlx::PgConnection::connect(&base).await?;
                connection.execute(db::sqlx::AssertSqlSafe(sql)).await?;
                connection.close().await
            })
            .map_err(|error| error.to_string())
    })
    .join()
    .map_err(|panic| format!("the schema thread panicked: {panic:?}"))?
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
