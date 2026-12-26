import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

  readonly server = createServer(async (request, response) => {
    const route = `${request.method} ${request.url}`;
    if (request.method !== "GET") this.writes.push(route);
    const send = (data: unknown, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };
    const fields = request.method === "GET" ? {} : await json(request);
    assert.ok(fields && typeof fields === "object");
    switch (route) {
      case "GET /api/v1/projects/project/test":
        return send({ id: 5, name: "test", uuid: "test" });
      case "GET /api/v1/applications":
        return send(this.app ? [this.app] : []);
      case "GET /api/v1/applications/rust":
        return send(this.app);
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
  const cwd = await mkdtemp(resolve(".alchemy", "simulation-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const file of ["alchemy.run.ts", "rust.ts", "package.json"]) {
    await copyFile(file, resolve(cwd, file));
  }
  const place = (values: typeof target) =>
    writeFile(resolve(cwd, "staging.local.json"), JSON.stringify(values));
  await place(target);
  const env = {
    HOME: cwd,
    PATH: process.env.PATH,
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
  return { api, run, place };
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
