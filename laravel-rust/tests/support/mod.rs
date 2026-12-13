//! Scratch files for test applications: each application gets its own SQLite database path in
//! the system temp directory, and the files it leaves there (the database, its journal and WAL
//! files, the mail folder beside it) go when the application does.

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use laravel::Application;
use laravel::foundation::ApplicationBuilder;

static DATABASES: AtomicUsize = AtomicUsize::new(0);

thread_local! {
    /// The scratch files of the applications made on this thread. libtest runs each test on its
    /// own thread, so they go when the test's thread ends.
    // NOTE: the framework keeps an application's container alive after the test drops it, so a
    // guard bound there is never dropped.
    static SCRATCH: RefCell<Vec<Scratch>> = const { RefCell::new(Vec::new()) };
}

/// The files at one database path.
struct Scratch(PathBuf);

impl Scratch {
    fn new(prefix: &str) -> Self {
        let number = DATABASES.fetch_add(1, Ordering::Relaxed);
        let scratch =
            Self(std::env::temp_dir().join(format!("zagrajmy-{prefix}-{}-{number}.sqlite3", std::process::id())));
        // NOTE: a run killed before its drop leaves files a later process with the same id would read.
        scratch.remove();
        scratch
    }

    fn remove(&self) {
        let path = self.0.display();
        for suffix in ["", "-wal", "-shm", "-journal"] {
            drop(std::fs::remove_file(format!("{path}{suffix}")));
        }
        drop(std::fs::remove_dir_all(format!("{path}-mail")));
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        self.remove();
    }
}

/// An application built by `configure` around a fresh database path, whose files are removed when
/// the test's thread ends. Mail written by the `file` mailer belongs in `<path>-mail`.
pub(crate) fn scratch_app(prefix: &str, configure: impl FnOnce(&Path) -> ApplicationBuilder) -> Application {
    let scratch = Scratch::new(prefix);
    let application = configure(&scratch.0).create();
    SCRATCH.with_borrow_mut(|files| files.push(scratch));
    application
}
