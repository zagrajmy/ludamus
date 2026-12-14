//! Expired file sessions, swept on a tick. The framework's file store deletes them on a lottery
//! instead: one request in fifty reads the metadata of every file in the directory before it
//! answers, so that request waits on the whole directory, and a cookieless request (a probe, a
//! bot, an MCP call) adds a file. With the files two hours of traffic leave, the request that drew
//! the lottery took over a second (`BENCHMARKS.md`).

use std::path::Path;
use std::time::{Duration, SystemTime};

use laravel::config::session::Driver;

/// Deletes the session files in `directory` last written more than `lifetime` before `now`, as
/// the file store's own collector does: a name starting with a dot is skipped unless it is a
/// `.tmp` file a write left behind. Answers how many it deleted.
///
/// # Errors
///
/// Returns the error from reading the directory; a file that is gone or cannot be deleted is
/// passed over, as the store's collector passes it over.
pub(crate) fn sweep(directory: &Path, lifetime: Duration, now: SystemTime) -> std::io::Result<usize> {
    let entries = match std::fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error),
    };
    let mut deleted: usize = 0;
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') && !name.ends_with(".tmp") {
            continue;
        }
        let expired = entry
            .metadata()
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .is_some_and(|modified| now.duration_since(modified).unwrap_or_default() > lifetime);
        if expired && std::fs::remove_file(entry.path()).is_ok() {
            deleted = deleted.saturating_add(1);
        }
    }
    Ok(deleted)
}

/// The server's sweep: the configured file session directory, on a blocking thread.
///
/// # Errors
///
/// Returns the error from reading the directory, or from the blocking thread.
pub(crate) async fn tick() -> laravel::Result<()> {
    let config = laravel::config();
    if !matches!(config.session.driver, Driver::File) {
        return Ok(());
    }
    let directory = config.app.base_path.join(&config.session.files);
    let lifetime = *config.session.lifetime;
    let deleted = tokio::task::spawn_blocking(move || sweep(&directory, lifetime, SystemTime::now()))
        .await
        .map_err(|error| laravel::Error::msg(format!("the session sweep did not finish: {error}")))??;
    if deleted > 0 {
        tracing::info!(deleted, "expired session files deleted");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs::{File, FileTimes};

    use super::*;

    const LIFETIME: Duration = Duration::from_hours(2);

    fn written(directory: &Path, name: &str, at: SystemTime) {
        let file = File::create(directory.join(name)).expect("the test writes its files");
        file.set_times(FileTimes::new().set_modified(at))
            .expect("the test dates its files");
    }

    fn left(directory: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(directory)
            .expect("the directory is there")
            .map(|entry| entry.expect("an entry").file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let directory = std::env::temp_dir().join(format!("session-sweep-{name}-{}", std::process::id()));
        drop(std::fs::remove_dir_all(&directory));
        std::fs::create_dir_all(&directory).expect("the test makes its directory");
        directory
    }

    #[test]
    fn deletes_only_what_outlived_the_lifetime() {
        let directory = scratch("lifetime");
        let now = SystemTime::now();
        let stale = now
            .checked_sub(Duration::from_secs(2 * 60 * 60 + 1))
            .expect("a time before now");
        let fresh = now.checked_sub(Duration::from_mins(119)).expect("a time before now");
        written(&directory, "stale", stale);
        written(&directory, "fresh", fresh);
        written(&directory, ".abandoned.42.1.tmp", stale);
        written(&directory, ".keep", stale);

        let deleted = sweep(&directory, LIFETIME, now).expect("the sweep reads the directory");

        assert_eq!(deleted, 2, "the stale session and the abandoned temporary file");
        assert_eq!(
            left(&directory),
            [".keep", "fresh"],
            "a live session and a dotfile stay"
        );
        drop(std::fs::remove_dir_all(&directory));
    }

    #[test]
    fn a_missing_directory_is_nothing_to_sweep() {
        let directory = scratch("missing").join("never-made");

        assert_eq!(sweep(&directory, LIFETIME, SystemTime::now()).ok(), Some(0));
    }
}
