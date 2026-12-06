#![expect(
    clippy::multiple_crate_versions,
    reason = "base64 0.22 and 0.23 both come from inside laravel-rust 0.2's own dependency tree"
)]
use std::process::ExitCode;

// mimalloc handles a server's many small, short-lived allocations across threads faster than the system allocator...
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() -> ExitCode {
    app::configure().run()
}
