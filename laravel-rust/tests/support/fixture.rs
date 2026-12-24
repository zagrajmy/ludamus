//! Django's schema as its migrations make it on each database (`tests/fixtures/schema.sql`,
//! `tests/fixtures/schema.pg.sql`, generated from Django), and the catalog to compare a database
//! with it: `tests/schema.rs`'s, beside the support module, as it branches per database too.

use laravel::db::{self, Driver};

use crate::support::Database;

const SQLITE_SCHEMA: &str = include_str!("../fixtures/schema.sql");
const POSTGRES_SCHEMA: &str = include_str!("../fixtures/schema.pg.sql");

/// Django's tables as its migrations make them, no rows, on the test's database, as on a
/// database Django built before this server ran.
pub(crate) async fn load_django_schema() -> laravel::Result<()> {
    let connection = db::default_connection()?;
    let schema = if connection.driver() == Driver::Postgres {
        POSTGRES_SCHEMA
    } else {
        SQLITE_SCHEMA
    };
    connection.query(schema).unprepared().await?;
    Ok(())
}

/// Django's schema as its migrations make it on the test's kind of database, loaded into a
/// database of its own.
pub(crate) async fn fixture_database(name: &str) -> Result<Database, db::sqlx::Error> {
    use db::sqlx::{Connection, Executor};
    let database = crate::support::database(name, "");
    if on_postgres(&database) {
        let mut connection = db::sqlx::PgConnection::connect(&database.url).await?;
        connection.execute(db::sqlx::AssertSqlSafe(POSTGRES_SCHEMA)).await?;
        connection.close().await?;
    } else {
        let mut connection = db::sqlx::SqliteConnection::connect(&database.url).await?;
        connection.execute(db::sqlx::AssertSqlSafe(SQLITE_SCHEMA)).await?;
        connection.close().await?;
    }
    Ok(database)
}

/// Every table, column, index and constraint of `database`, one line each, sorted,
/// leaving out the tables named in `except`.
pub(crate) async fn schema_of(database: &Database, except: &[&str]) -> Result<Vec<String>, db::sqlx::Error> {
    use db::sqlx::Connection;
    let url = database.url.as_str();
    let lines = if on_postgres(database) {
        let mut connection = db::sqlx::PgConnection::connect(url).await?;
        let mut lines = Vec::new();
        for query in POSTGRES_CATALOG {
            lines.extend(
                db::sqlx::query_scalar::<_, String>(query)
                    .fetch_all(&mut connection)
                    .await?,
            );
        }
        connection.close().await?;
        lines
    } else {
        let mut connection = db::sqlx::SqliteConnection::connect(url).await?;
        let lines = db::sqlx::query_scalar::<_, String>(SQLITE_CATALOG)
            .fetch_all(&mut connection)
            .await?;
        connection.close().await?;
        lines
    };
    let mut lines: Vec<String> = lines
        .into_iter()
        .filter(|line| !except.iter().any(|table| line.starts_with(&format!("{table} "))))
        .collect();
    lines.sort();
    Ok(lines)
}

const SQLITE_CATALOG: &str = "SELECT tbl_name || ' ' || type || ' ' || name || ' ' || COALESCE(sql, '')
    FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'";

/// Postgres's catalog in the test's schema (`search_path`), with no schema named.
const POSTGRES_CATALOG: [&str; 3] = [
    "SELECT table_name || ' column ' || column_name || ' ' || data_type || ' '
            || COALESCE(character_maximum_length::text, '') || ' ' || is_nullable || ' '
            || COALESCE(column_default, '') || ' ' || is_identity
       FROM information_schema.columns WHERE table_schema = current_schema()",
    "SELECT tablename || ' index ' || replace(indexdef, current_schema() || '.', '')
       FROM pg_indexes WHERE schemaname = current_schema()",
    "SELECT conrelid::regclass::text || ' constraint ' || conname || ' ' || pg_get_constraintdef(oid)
       FROM pg_constraint WHERE connamespace = current_schema()::regnamespace",
];

fn on_postgres(database: &Database) -> bool {
    database.connection == "pgsql"
}
