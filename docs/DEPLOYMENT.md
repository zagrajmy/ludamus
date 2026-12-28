# Rust cutover gate

**Hold production.** The current production root served Django assets and the
staging root served Rust SSR during the December 28 check. A single host cannot
prove all spheres or jobs have switched. See [staging Rust](https://github.com/zagrajmy/ludamus/actions/runs/52034536650)
and [production Django](https://github.com/zagrajmy/ludamus/actions/runs/51944023325).
These runs predate this candidate.

## Before approval

1. Resolve [private track parity](https://github.com/zagrajmy/ludamus/issues/2112).
   On a future event with closed enrollment give an account one confirmed place,
   one waiting place and only a companion's place in a third session. Keep the
   first session on a second public track. The first hide must report three
   sessions and three places. Cancel must leave track and places unchanged.
   Confirm, then check outsiders cannot see or join any of the three. Each holder
   must still release their place. The manager in the third session sees only the
   group management link, with no personal Cancel or Enroll. Verify the database.
   A second public track never overrides a private track.
2. Coordinate [subscriptions](https://github.com/zagrajmy/ludamus/pull/2099)
   with Fancysnake. At this revision the freeze is db_main.0212_sphere_provisioning.
   If the PR lands first, regenerate both SQL baselines, fixtures and CI seed
   revision at 0214. Rehearse the data migration and the reverse conversion of
   consent and delivery settings on a clone before approving a rollback target.
   Otherwise rebase the Rust migration, shared client and tests onto this branch.
   Keep WorkOS #1400 out of this change. Preserve Auth0 and its callbacks.
3. Compare a sanitized production schema dump with the migration fixtures. Require
   the full migration history through 0212 and check for pending operations. Confirm
   a backup and restore point, tested restore time and retained media. Keep
   django_migrations, django_session, django_site, auth, content types, permissions,
   admin and other bookkeeping tables. Preserve secret keys and cookie scopes.
   Rust migrations are additive on the frozen schema. Never replay a baseline
   onto a partially migrated database.
4. Record the actual running Django image digest, configuration, Worker version,
   database point and routing state. Retain that image and the existing Coolify
   app. Check the digest can be pulled. Keep the legacy workflow filenames on
   the default branch so dispatch at the eventual v1 ref remains available.
   A source tag cannot recover an image, database, credentials or media.
5. In isolated staging restore a current clone. Run the candidate image as
   non-root, migrate once and repeat to check idempotence. Deploy Parley at the
   same reviewed SHA before the app. Confirm Parley configuration, health,
   assets, translated pages, login and logout, organizer creation and authenticated
   subdomain editor, uploads, payments, inbound hooks and worker delivery. Check
   all forced routes, old upstream-only paths, canary flags and sweep ownership.
   A disabled upstream must leave every required route working. Use one scheduler
   and one consumer per queue. Drain legacy work and reconcile pending deliveries.
6. Rehearse failback on that same staging database after Rust writes. Quiesce
   writes, drain workers, route back to the saved compatible app, restore worker
   ownership, check sessions, tenant writes, jobs and webhooks, then return to
   Rust. If a schema change is incompatible, keep traffic stopped and restore
   the tested backup with write reconciliation. Do not blindly downgrade.
   Record this evidence and obtain explicit approval before live changes.

## Tagging and release

Freeze merges and recheck the reviewed head, checks and base. Fetch main and
query the remote for both refs/tags/v1 and its peeled target. Stop on an existing
tag, a lookup error, or any change to main. Never force or move the tag.
Under the merge freeze, the approved release operator records the actual
Django-containing main tip immediately before merging. Verify its migration
level and legacy dispatch files. Tag only that commit with an annotated v1
and push only the new tag, without force. Keep the merge freeze through merge
and verify the resulting main commit's first parent equals the peeled v1 commit.
Do not tag a PR head, a synthetic merge, or the current preparation base in advance.

Use the manual Rust staging and production workflows with the reviewed immutable
SHA. They order Parley before the app. A release does not itself prove routing.
Confirm the Rust app UUID, host routing, certificates, session volume, migration
logs and observability before any traffic change. Keep the previous app ready
for immediate traffic failback. Dispatch the legacy workflow at v1 only as a
separately approved recovery operation after checking compatibility, secrets,
permissions and the Worker it would deploy. Prefer the recorded known-good
digest over rebuilding. Retire these recovery paths only after the rollback
window closes.
