# Ludamus server

See [local setup and checks](../docs/LOCAL_DEV.md), [cutover gates](../docs/DEPLOYMENT.md)
and [runtime operations](RELEASE.md).

The production image includes a Rust executable, Node SSR, compiled browser assets,
Markdown content and static files. Run the following from the repository root.

`mise install` in the repository root installs the pinned Rust and Node.

```sh
docker build -f docker/rust.Dockerfile -t ludamus:local .
bash laravel-rust/scripts/image-check.sh ludamus:local
```

## Page types come from the Rust structs

A struct sent to a page as props, or returned as JSON, derives `ts_rs::TS` next
to `Serialize` and carries `#[ts(export)]`; serde's `rename_all`, `tag`,
`flatten` and `skip` apply to the TypeScript too. The page imports the type
from `resources/js/generated/` (committed, never edited by hand) and keeps no
twin. Where `Serialize` hands over a `&'static str` that stands for a few
values, name them on the field with `#[ts(type = "\"a\" | \"b\"")]`; when two
structs share a name, give one `#[ts(rename = "...")]`.
`npm run types:generate` rewrites the folder (`TS_RS_EXPORT_DIR` and
`TS_RS_LARGE_INT` are set in `.cargo/config.toml`, so `i64` is `number`).
`scripts/lint.sh` ends with `scripts/types.sh check`, which regenerates and
fails when the committed files differ from what the structs produce.

Props that a handler assembles with `props!` or `json!` (the page's own top
level, the Inertia flash, the proposal wizard) have no struct, so their
TypeScript stays hand-written.
