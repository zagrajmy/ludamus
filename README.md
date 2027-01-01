# Ludamus

Ludamus runs tabletop events. The application server, background jobs, Inertia pages
and React SSR process live in [laravel-rust](laravel-rust/README.md).
[Parley](workers/parley) and the other Workers remain separate.

- [Build, run and test](docs/LOCAL_DEV.md)
- [Cutover, deployment and rollback](docs/DEPLOYMENT.md)
- [Operational details](laravel-rust/RELEASE.md)
- [Contributing and licensing](CONTRIBUTING.md)

Keep `src/ludamus/{client,content,static,locale}`. Vite imports the shared TypeScript
and Font Awesome assets, the catalog builder reads the Polish PO file, and the
runtime serves static files and content. The historical directory names and
database identifiers are compatibility contracts.

This branch prepares source retirement. Merging it does not switch production traffic.
