# Rust applications on Coolify

Two Alchemy stacks manage Rust independently of Django:

- `alchemy.run.ts` provisions a stopped Docker Image app on port 8000 and a
  session volume. Its encrypted state protects those resources across runs.
- `release.run.ts` builds and pushes an image, syncs the runtime settings,
  pins the tag, deploys and checks health. It looks up the provisioned app
  without adopting it. Each dispatch uses fresh in-memory state, so even
  the same SHA picks up configuration changes and redeploys.

Neither stack changes public domains. Leave them on Django until cutover.

## Check without credentials

Use Node 26 from the repository toolchain. From `infra/coolify`:

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

The tests run the Alchemy CLI against a loopback Coolify simulation with
throwaway state. They check creation, repeat applies, drift detection and
repair, replacement protection and refusal to adopt an existing app. Release
tests use real Git commits, Varlock and a fake Docker CLI. They exercise
rollback, same-SHA redeploys, routing overrides, failure and target checks.
They do not push an image or establish compatibility with live Coolify.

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

## Release and rollback

Dispatch **Deploy the Rust server to staging** or **Deploy the Rust server to
production** from a trusted ref. GitHub enforces the environment and
concurrency rules, checks out the selected image source separately, and
provides GHCR authentication and Buildx. The release token needs Coolify
read, write and deploy permissions. No provisioning state or passphrase is
needed on the runner.

Alchemy checks the full commit SHA, app UUID, stage-specific name and image
repository before publishing. It validates the workflow ref's `.env.schema`
with Varlock. The release action sends literal non-preview values in one
bulk request without storing them as resource inputs. Empty settings leave
existing values alone, except the routing keys: removing `ROLLOUT_FORCE`,
for example, clears the override.

A successful run requires a finished Coolify deployment and
`running:healthy` with the requested tag. If the trigger times out, check
Coolify before retrying: the deployment may already be running. A failed
run can leave updated settings or a pinned tag. Do not redeploy from the
Coolify UI without checking them.

To roll back, dispatch the same workflow with the full previous commit SHA.
This rebuilds the old code with **current** runtime settings. It does not
undo database migrations, restore old secrets or move public traffic.
