#![expect(
    clippy::multiple_crate_versions,
    reason = "base64 0.22 and 0.23 both come from inside laravel-rust 0.2's own dependency tree"
)]
use std::io::Write as _;
use std::process::ExitCode;

use laravel::config::Env;

// mimalloc handles a server's many small, short-lived allocations across threads faster than the system allocator...
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() -> ExitCode {
    // Django's env file, read under Django's names (`app::django_env`).
    let env = Env::from_process();
    let mut stderr = std::io::stderr().lock();
    for notice in app::django_env::notices(&env) {
        drop(writeln!(stderr, "zagrajmy-rust: {notice}"));
    }
    if let Err(problems) = app::django_env::check(&env) {
        for problem in problems {
            drop(writeln!(stderr, "zagrajmy-rust: {problem}"));
        }
        return ExitCode::FAILURE;
    }
    drop(stderr);
    app::configure().with_envs(app::django_env::derived(&env)).run()
}
