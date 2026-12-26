# Rust applications on Coolify

This stack creates a **stopped Docker Image application** on port 8000 and a
persistent session volume. Use one stack per GitHub Environment. It does not
move traffic, set application secrets, pin an image tag or start a release.
[GitHub Actions](../../.github/workflows/deploy-rust-coolify.yml) owns those
release settings. Keep public domains on Django until cutover.

## Check without credentials

Use Node 26 from the repository toolchain. From `infra/coolify`:

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

The tests run the Alchemy CLI against a loopback Coolify simulation with
throwaway state. They check creation, repeat applies, drift detection and
repair, replacement protection and refusal to adopt an existing app.
They do not establish compatibility with a particular live Coolify version.

The [provider](https://github.com/lachieh/alchemy-coolify/tree/95c32037b23ec969deb296e0c5abb96b3d831111)
ships compiled JavaScript. The lockfile pins the archive and its integrity.
Its Alchemy and Effect versions differ from Parley's, so this directory has
its own npm install. Review the source and rebuild `dist` before updating it.

## Plan staging first

1. In Coolify, find the existing Django app's project, environment, server
   and destination. Use the same placement for Rust. Create an ignored
   `staging.local.json` here, replacing all four values:

   ```json
   {
     "projectUuid": "project-uuid",
     "environmentName": "coolify-environment-name",
     "serverUuid": "server-uuid",
     "destinationUuid": "destination-uuid"
   }
   ```

2. Load `COOLIFY_URL` (the HTTPS origin), `COOLIFY_TOKEN` and a stable
   `ALCHEMY_STATE_PASSPHRASE` from your secret manager. Use read access for
   planning. Provisioning needs write access, not deployment permission.
   Keep one operator checkout. Back up `.alchemy/` and keep the passphrase
   separately. Do not start a second state store for the same resources.

3. Review the plan. On a fresh stage expect **only** `Rust` and `Sessions`
   to be created. Stop if an app already exists or placement is uncertain.
   Do not adopt a namesake or override protection.

   ```sh
   export COOLIFY_API_BASE_URL="${COOLIFY_URL:?}/api/v1"
   npm run plan -- --stage staging
   ```

4. After approval, apply interactively. Here `deploy` applies the stack;
   the stack has no Coolify deployment resource.

   ```sh
   npx --no-install alchemy deploy --stage staging
   npx --no-install alchemy drift --stage staging --no-input
   ```

   An ordinary plan compares against saved state. `drift` reads Coolify and
   exits 2 for drift. Review differences before repair. **Do not add `--yes`
   to a read-only drift check**: it authorizes repairs.

5. Copy the output `RUST_APP_UUID` to the corresponding GitHub Environment.
   Never overwrite Django's `COOLIFY_APP_UUID`. Repeat for `production-coolify`
   with its own placement file and credentials only after verifying staging.

## Before the first release

Finish the [release checklist](../../laravel-rust/RELEASE.md#before-the-first-deploy).
In particular:

- Check GHCR pull access, one instance, `unless-stopped`, a 30-second stop
  grace period, and connectivity to `DJANGO_UPSTREAM` on the private network.
- Confirm Coolify uses the image's Docker health check, which probes both
  Django-compatible `/healthz/` and the SSR process. The provider disables
  Coolify's separate HTTP probe. Do not substitute an HTTP-only check.
- Verify `/app/laravel-rust/storage/framework/sessions` persists. If Django
  uses disk media, attach its existing volume at `/app/media` separately.
  The provider prefixes named volumes with the app UUID, so a second volume
  called `media` would not share Django's files.
