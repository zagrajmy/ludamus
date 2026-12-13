//! `migrations!` reads the directory when the crate compiles; a new migration file must rebuild it.

fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
}
