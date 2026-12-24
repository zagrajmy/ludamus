//! The framework's sessions as files, in two tiers, and their sweep.
//!
//! A request without a session cookie (a probe, a bot, an MCP call) starts a session, and the
//! framework stores it. Django keeps its CSRF cookie a year, so the lifetime here is a year too,
//! and the framework's file store would keep every such file that long. [`Visits`] keeps a
//! session nobody came back with in `.fresh/` and moves it up on the first request that presents
//! its cookie; the sweep deletes what stays in `.fresh/` after [`FRESH`].
//!
//! The framework's file store also deletes on a lottery: one request in fifty reads the metadata
//! of every file before it answers. With the files two hours of traffic leave, that request took
//! over a second (`BENCHMARKS.md`), so the sweep runs on a tick instead.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use laravel::config::session::Driver;
use laravel::session::{Identity, SessionStore, Write};

/// How long a session lives when no request ever came back with its cookie.
///
/// NOTE: a person who loads one page and submits its form more than a day later, with no request
/// between, is asked to try again.
pub(crate) const FRESH: Duration = Duration::from_hours(24);

const FRESH_DIRECTORY: &str = ".fresh";

/// The `file` session driver: a session's file is in `directory` once a request came back with
/// its cookie, and in `directory/.fresh` until then.
#[derive(Debug, Clone)]
pub(crate) struct Visits {
    directory: PathBuf,
}

impl Visits {
    pub(crate) fn new(directory: impl Into<PathBuf>) -> Self {
        Self {
            directory: directory.into(),
        }
    }

    fn fresh(&self) -> PathBuf {
        self.directory.join(FRESH_DIRECTORY)
    }
}

async fn read_within(path: &Path, lifetime: Duration) -> Option<String> {
    let modified = tokio::fs::metadata(path).await.ok()?.modified().ok()?;
    if SystemTime::now().duration_since(modified).unwrap_or_default() > lifetime {
        return None;
    }
    tokio::fs::read_to_string(path).await.ok()
}

/// Writes the whole payload beside `path` and renames it into place, so a reader never sees half
/// a session and two writers never share a temporary file.
async fn replace(path: &Path, id: &str, payload: String) -> std::io::Result<()> {
    static WRITES: AtomicU64 = AtomicU64::new(0);

    let Some(directory) = path.parent() else {
        return Err(std::io::Error::other("a session file has a directory"));
    };
    tokio::fs::create_dir_all(directory).await?;
    let write = WRITES.fetch_add(1, Ordering::Relaxed);
    let temporary = directory.join(format!(".{id}.{}.{write}.tmp", std::process::id()));
    let written = match tokio::fs::write(&temporary, payload).await {
        Ok(()) => tokio::fs::rename(&temporary, path).await,
        Err(error) => Err(error),
    };
    if written.is_err() {
        drop(tokio::fs::remove_file(&temporary).await);
    }
    written
}

async fn remove(path: &Path) -> std::io::Result<()> {
    match tokio::fs::remove_file(path).await {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

impl SessionStore for Visits {
    async fn read(&self, id: &str, lifetime: Duration) -> laravel::Result<Option<String>> {
        if let Some(payload) = read_within(&self.directory.join(id), lifetime).await {
            return Ok(Some(payload));
        }
        Ok(read_within(&self.fresh().join(id), lifetime.min(FRESH)).await)
    }

    async fn write(
        &self,
        id: &str,
        payload: String,
        _lifetime: Duration,
        _identity: &Identity,
        write: Write,
    ) -> laravel::Result<()> {
        let kept = self.directory.join(id);
        let fresh = self.fresh().join(id);
        if write == Write::New {
            return Ok(replace(&fresh, id, payload).await?);
        }
        // SAFETY: a request in flight during a logout must not store the destroyed session again.
        if tokio::fs::try_exists(&kept).await? {
            return Ok(replace(&kept, id, payload).await?);
        }
        if tokio::fs::try_exists(&fresh).await? {
            replace(&kept, id, payload).await?;
            remove(&fresh).await?;
        }
        Ok(())
    }

    async fn destroy(&self, id: &str) -> laravel::Result<()> {
        remove(&self.directory.join(id)).await?;
        Ok(remove(&self.fresh().join(id)).await?)
    }
}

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
    let deleted = tokio::task::spawn_blocking(move || {
        let now = SystemTime::now();
        let kept = sweep(&directory, lifetime, now)?;
        let fresh = sweep(&directory.join(FRESH_DIRECTORY), lifetime.min(FRESH), now)?;
        std::io::Result::Ok(kept.saturating_add(fresh))
    })
    .await
    .map_err(|error| laravel::Error::msg(format!("the session sweep did not finish: {error}")))??;
    if deleted > 0 {
        crate::note!(deleted, "expired session files deleted");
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

    fn scratch(name: &str) -> PathBuf {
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

    const YEAR: Duration = Duration::from_hours(24 * 7 * 52);

    async fn save(store: &Visits, id: &str, payload: &str, write: Write) {
        store
            .write(id, payload.to_owned(), YEAR, &Identity::default(), write)
            .await
            .expect("the store writes");
    }

    fn two_days_ago() -> SystemTime {
        SystemTime::now()
            .checked_sub(Duration::from_hours(48))
            .expect("a time before now")
    }

    #[tokio::test]
    async fn a_session_nobody_came_back_with_is_swept_after_a_day() {
        let directory = scratch("never-back");
        let store = Visits::new(&directory);
        save(&store, "probe", "{}", Write::New).await;
        written(&directory.join(FRESH_DIRECTORY), "probe", two_days_ago());

        assert_eq!(store.read("probe", YEAR).await.expect("the store reads"), None);
        let deleted = sweep(&directory.join(FRESH_DIRECTORY), FRESH, SystemTime::now());

        assert_eq!(deleted.ok(), Some(1));
        assert_eq!(left(&directory), [FRESH_DIRECTORY], "nothing was kept for the year");
        drop(std::fs::remove_dir_all(&directory));
    }

    #[tokio::test]
    async fn a_session_someone_came_back_with_is_kept_the_whole_lifetime() {
        let directory = scratch("came-back");
        let store = Visits::new(&directory);
        save(&store, "visitor", "first", Write::New).await;
        let read = store.read("visitor", YEAR).await.expect("the store reads");
        save(&store, "visitor", "second", Write::Existing).await;
        written(&directory, "visitor", two_days_ago());

        let deleted = sweep(&directory, YEAR, SystemTime::now()).expect("the sweep reads")
            + sweep(&directory.join(FRESH_DIRECTORY), FRESH, SystemTime::now()).expect("the sweep reads");

        assert_eq!(read.as_deref(), Some("first"));
        assert_eq!(deleted, 0);
        assert!(
            left(&directory.join(FRESH_DIRECTORY)).is_empty(),
            "the session moved up"
        );
        assert!(directory.join("visitor").exists());
        drop(std::fs::remove_dir_all(&directory));
    }

    #[tokio::test]
    async fn a_destroyed_session_is_not_stored_again_by_a_request_in_flight() {
        let directory = scratch("destroyed");
        let store = Visits::new(&directory);
        save(&store, "fresh", "{}", Write::New).await;
        save(&store, "kept", "{}", Write::New).await;
        save(&store, "kept", "{}", Write::Existing).await;

        store.destroy("fresh").await.expect("the store destroys");
        store.destroy("kept").await.expect("the store destroys");
        save(&store, "fresh", "late", Write::Existing).await;
        save(&store, "kept", "late", Write::Existing).await;

        assert_eq!(store.read("fresh", YEAR).await.expect("the store reads"), None);
        assert_eq!(store.read("kept", YEAR).await.expect("the store reads"), None);
        drop(std::fs::remove_dir_all(&directory));
    }

    #[test]
    fn a_missing_directory_is_nothing_to_sweep() {
        let directory = scratch("missing").join("never-made");

        assert_eq!(sweep(&directory, LIFETIME, SystemTime::now()).ok(), Some(0));
    }
}
