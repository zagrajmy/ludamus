import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { json } from "node:stream/consumers";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";

import { placement, stageName } from "./rust.ts";

const target = {
  projectUuid: "project",
  environmentName: "test",
  serverUuid: "server",
  destinationUuid: "destination",
};

type Row = Record<string, unknown>;

class CoolifyApi {
  app?: Row;
  volume?: Row;
  writes: string[] = [];
  runtime = new Map<string, string>();
  rejectEnvironment = false;
  deployment = "finished";
  health = "running:healthy";
  replaceAfterDeployment = false;

  readonly server = createServer(async (request, response) => {
    const route = `${request.method} ${request.url}`;
    if (request.method !== "GET") this.writes.push(route);
    const send = (data: unknown, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };
    const fields =
      request.method === "GET" || route.includes("/deploy?") ? {} : await json(request);
    assert.ok(fields && typeof fields === "object");
    switch (route) {
      case "GET /api/v1/projects/project/test":
        return send({ id: 5, name: "test", uuid: "test" });
      case "GET /api/v1/applications":
        return send(this.app ? [this.app] : []);
      case "GET /api/v1/applications/rust":
        return send({ ...this.app, status: this.health });
      case "PATCH /api/v1/applications/rust/envs/bulk": {
        assert.ok("data" in fields && Array.isArray(fields.data));
        if (this.rejectEnvironment) return send({ message: JSON.stringify(fields) }, 400);
        for (const { key, value, is_preview, is_literal } of fields.data) {
          assert.equal(is_preview, false);
          assert.equal(is_literal, true);
          this.runtime.set(key, value);
        }
        return send(fields.data, 201);
      }
      case "POST /api/v1/deploy?uuid=rust":
        return send({ deployments: [{ resource_uuid: "rust", deployment_uuid: "release" }] });
      case "GET /api/v1/deployments/release":
        if (this.replaceAfterDeployment && this.app) this.app.docker_registry_image_tag = "latest";
        return send({ deployment_uuid: "release", status: this.deployment });
      case "POST /api/v1/applications/dockerimage":
        this.app = { ...fields, uuid: "rust", environment_id: 5, build_pack: "dockerimage" };
        return send({ uuid: "rust" }, 201);
      case "PATCH /api/v1/applications/rust":
        this.app = { ...this.app, ...fields, settings: fields };
        return send({ uuid: "rust" });
      case "GET /api/v1/applications/rust/storages":
        return send({ persistent_storages: this.volume ? [this.volume] : [], file_storages: [] });
      case "POST /api/v1/applications/rust/storages":
        assert.ok("name" in fields);
        this.volume = { ...fields, uuid: "volume", id: 1, name: `rust-${fields.name}` };
        return send(this.volume, 201);
      default:
        return send({ message: `Unexpected Coolify request: ${route}` }, 409);
    }
  });
}

async function simulation(t: TestContext) {
  const api = new CoolifyApi();
  api.server.listen(0, "127.0.0.1");
  t.after(() => {
    api.server.close();
  });
  await once(api.server, "listening");
  const address = api.server.address();
  assert.ok(address && typeof address !== "string");

  // SAFETY: isolate the CLI from real state, placement files, credentials and profiles.
  await mkdir(".alchemy", { recursive: true });
  const root = await mkdtemp(resolve(".alchemy", "simulation-"));
  const cwd = resolve(root, "infra/coolify");
  await mkdir(cwd, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ["alchemy.run.ts", "release.run.ts", "rust.ts", "package.json"]) {
    await copyFile(file, resolve(cwd, file));
  }
  const place = (values: typeof target) =>
    writeFile(resolve(cwd, "staging.local.json"), JSON.stringify(values));
  await place(target);
  const env = {
    HOME: cwd,
    PATH: `${root}:${resolve("node_modules/.bin")}:${process.env.PATH}`,
    CI: "true",
    COOLIFY_TOKEN: "test-only",
    COOLIFY_API_BASE_URL: `http://127.0.0.1:${address.port}/api/v1`,
    ALCHEMY_STATE_PASSPHRASE: randomBytes(32).toString("hex"),
  };
  const run = (...args: string[]) =>
    promisify(execFile)(
      process.execPath,
      [resolve("node_modules/alchemy/bin/cli.js"), ...args, "--no-input", "--stage", "staging"],
      { cwd, env, timeout: 30_000 },
    );
  return { api, run, place, root, env, cwd };
}

test("refuses an implicit stage, missing environment or release override", () => {
  assert.throws(() => stageName("prod"));
  assert.throws(() => placement(JSON.stringify({ ...target, environmentName: "" })));
  assert.throws(() => placement(JSON.stringify({ ...target, tag: "latest" })));
});

test("provisions once and repairs the port without touching a release or routing", async (t) => {
  const { api, run, place } = await simulation(t);
  await run("plan");
  assert.equal(api.writes.length, 0);
  await run("deploy", "--yes");
  assert.ok(api.app);
  assert.equal(api.app.docker_registry_image_name, "ghcr.io/zagrajmy/ludamus-rust");
  assert.equal(api.app.instant_deploy, false);
  assert.equal(api.app.autogenerate_domain, false);
  assert.equal(api.app.is_auto_deploy_enabled, false);
  assert.equal(api.app.environment_name, "test");
  assert.equal(api.app.destination_uuid, "destination");
  assert.equal(api.volume?.mount_path, "/app/laravel-rust/storage/framework/sessions");

  api.app.docker_registry_image_tag = "sha-1234";
  api.app.fqdn = "https://test.example.org";
  api.writes = [];
  await run("deploy", "--yes");
  await run("drift");
  api.app.ports_exposes = "9000";
  await assert.rejects(run("drift"), { code: 2 });
  assert.equal(api.writes.length, 0);
  await run("drift", "--repair");
  assert.equal(api.app.ports_exposes, "8000");
  assert.equal(api.app.docker_registry_image_tag, "sha-1234");
  assert.equal(api.app.fqdn, "https://test.example.org");

  await place({ ...target, serverUuid: "another" });
  api.writes = [];
  await assert.rejects(run("deploy", "--yes"), /protect/i);
  assert.equal(api.writes.length, 0);
});

test("refuses to take over an existing app with the same name", async (t) => {
  const { api, run } = await simulation(t);
  api.app = {
    uuid: "rust",
    name: "ludamus-rust-staging",
    build_pack: "dockerimage",
    environment_id: 5,
    docker_registry_image_name: "ghcr.io/zagrajmy/ludamus-rust",
  };
  await assert.rejects(run("deploy", "--yes"), /adopt|owned/i);
  assert.equal(api.writes.length, 0);
});

async function releaseFixture(t: TestContext) {
  const { root, run, api, env, cwd: controller } = await simulation(t);
  await run("deploy", "--yes");
  api.writes = [];
  for (const file of [".env.schema", ".env.production"]) {
    await copyFile(resolve("../..", file), resolve(root, file));
  }
  const cwd = resolve(root, "source");
  await mkdir(resolve(cwd, "docker"), { recursive: true });
  await writeFile(resolve(cwd, "docker/rust.Dockerfile"), "FROM scratch\n");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  git("init", "-q");
  git("add", ".");
  const commit = () => {
    git(
      "-c",
      "user.name=CI",
      "-c",
      "user.email=ci@example.org",
      "commit",
      "--allow-empty",
      "-qm",
      "image",
    );
    return git("rev-parse", "HEAD");
  };
  const previous = commit();
  const current = commit();
  await writeFile(
    resolve(root, "docker"),
    `#!/bin/sh
set -eu
[ -z "\${DB_PASSWORD:-}\${COOLIFY_TOKEN:-}" ] || exit 1
test -s docker/rust.Dockerfile || exit 1
printf '%s\\n' "$*" >> builds
`,
    { mode: 0o700 },
  );
  const settings = Object.assign(env, {
    RUST_APP_UUID: "rust",
    TARGET_SHA: current,
    ROOT_DOMAIN: "test.example.org",
    ALLOWED_HOSTS: ".test.example.org",
    SECRET_KEY: "secret-canary",
    DB_NAME: "app",
    DB_USER: "app",
    DB_PASSWORD: "password-canary",
    DB_PORT: "5432",
    DB_HOST: "postgres",
    AUTH0_DOMAIN: "auth.example.org",
    AUTH0_CLIENT_ID: "client",
    AUTH0_CLIENT_SECRET: "client-secret",
    CREDENTIALS_ENCRYPTION_KEY: "key",
    DJANGO_UPSTREAM: "http://django:8000",
    ROLLOUT_FORCE: "rust",
    EMAIL_URL: "",
  });
  const release = () =>
    promisify(execFile)("npm", ["run", "release", "--", "--stage", "staging"], {
      cwd: controller,
      env,
      timeout: 30_000,
    });
  return {
    api,
    release,
    settings,
    previous,
    current,
    git,
    builds: () => readFile(resolve(cwd, "builds"), "utf8"),
  };
}

test("releases a SHA, reapplies routing changes and rolls back without reprovisioning", async (t) => {
  const { api, release, settings, previous, current, git, builds } = await releaseFixture(t);
  api.runtime.set("EMAIL_URL", "unchanged");
  const { stdout, stderr } = await release();
  assert.doesNotMatch(stdout + stderr, /canary/);
  assert.match(
    await builds(),
    new RegExp(`buildx build .*--push .*ghcr.io/zagrajmy/ludamus-rust:sha-${current}`),
  );
  assert.deepEqual(api.writes, [
    "PATCH /api/v1/applications/rust/envs/bulk",
    "PATCH /api/v1/applications/rust",
    "POST /api/v1/deploy?uuid=rust",
  ]);
  assert.equal(api.runtime.get("RUN_MIGRATIONS"), "1");
  assert.equal(api.runtime.get("DB_PASSWORD"), "password-canary");
  assert.equal(api.runtime.get("IS_STAGING"), "true");
  assert.equal(api.runtime.get("EMAIL_URL"), "unchanged");
  assert.equal(api.runtime.get("ROLLOUT_FORCE"), "rust");
  assert.equal(api.runtime.has("COOLIFY_TOKEN"), false);
  assert.equal(api.runtime.has("WEB_PORT"), false);
  assert.equal(api.app?.docker_registry_image_tag, `sha-${current}`);
  settings.ROLLOUT_FORCE = "";
  await release();
  assert.equal(api.runtime.get("ROLLOUT_FORCE"), "");
  assert.equal(api.writes.filter((s) => s.startsWith("POST")).length, 2);
  git("checkout", "-q", previous);
  settings.TARGET_SHA = previous;
  await release();
  assert.equal(api.app?.docker_registry_image_tag, `sha-${previous}`);
  assert.equal(api.runtime.get("GIT_COMMIT_SHA"), previous.slice(0, 7));
});

test("rejects the wrong stage, checkout and invalid runtime before pushing or writing", async (t) => {
  const { api, release, settings, previous, current, builds, git } = await releaseFixture(t);
  assert.ok(api.app);
  api.app.name = "ludamus-rust-production-coolify";
  await assert.rejects(release(), /target/i);
  api.app.name = "ludamus-rust-staging";
  settings.TARGET_SHA = previous;
  await assert.rejects(release(), /checkout/i);
  settings.TARGET_SHA = current;
  settings.DB_PORT = "invalid";
  await assert.rejects(release(), /varlock.*DB_PORT/i);
  await assert.rejects(builds(), { code: "ENOENT" });
  settings.DB_PORT = "5432";
  git("rm", "docker/rust.Dockerfile");
  await assert.rejects(release(), /checkout/i);
  assert.deepEqual(api.writes, []);
});

test("stops on bulk sync errors and propagates failed deployments without logging secrets", async (t) => {
  const { api, release } = await releaseFixture(t);
  api.rejectEnvironment = true;
  await assert.rejects(release(), (error: Error) => {
    assert.match(error.message, /environment/i);
    assert.doesNotMatch(JSON.stringify(error), /canary/);
    return true;
  });
  assert.deepEqual(api.writes, ["PATCH /api/v1/applications/rust/envs/bulk"]);
  api.rejectEnvironment = false;
  api.deployment = "failed";
  await assert.rejects(release(), /did not finish successfully/i);
  api.deployment = "finished";
  api.replaceAfterDeployment = true;
  await assert.rejects(release(), /changed during health check/i);
});
