import * as Api from "@distilled.cloud/coolify";
import * as Coolify from "@lachieh/alchemy-coolify";
import * as Alchemy from "alchemy";
import { Effect, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { appName, image, stageName } from "./rust.js";

const providers = Coolify.providers();
const source = resolve("../../source");
const routing = [
  "DJANGO_UPSTREAM",
  "DJANGO_UPSTREAM_TIMEOUT_MS",
  "DJANGO_UPSTREAM_MAX_WAITING",
  "ROLLOUT_FORCE",
  "ROLLOUT_DEFAULT",
  "ROLLOUT_HOOKS",
  "ROLLOUT_SWEEPS",
  "ROLLOUT_POLL_SECONDS",
];

function runtime(sha: string, staging: boolean) {
  const result = spawnSync("varlock", ["load", "--format", "json-full", "--filter=!#compose"], {
    cwd: "../..",
    encoding: "utf8",
    env: {
      ...process.env,
      ENV: "production",
      DEBUG: "false",
      IS_STAGING: String(staging),
      DJANGO_SETTINGS_MODULE: "ludamus.edges.settings",
      GIT_COMMIT_SHA: sha.slice(0, 7),
      RUN_MIGRATIONS: "1",
    },
  });
  // SAFETY: never attach the child's output (resolved secrets) to an exception.
  let report: {
    config: Record<string, { value?: unknown }>;
    errors?: { configItems?: Record<string, unknown> };
  };
  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error("Could not read the Varlock validation report");
  }
  if (result.status !== 0) {
    const keys = Object.keys(report.errors?.configItems ?? {});
    throw new Error(
      `Varlock rejected the Rust environment: ${keys.join(", ") || "check .env.schema"}`,
    );
  }
  const values = Object.fromEntries(
    Object.entries(report.config).map(([key, item]) => [key, item.value]),
  );
  // SAFETY: absence must clear stale routing overrides, especially ROLLOUT_FORCE.
  for (const key of routing) values[key] ??= "";
  return Object.entries(values)
    .filter(([key, value]) => routing.includes(key) || (value != null && value !== ""))
    .map(([key, value]) => ({
      key,
      value: String(value),
      is_preview: false,
      is_literal: true,
      is_multiline: String(value).includes("\n"),
    }));
}

function publish(tag: string) {
  const { PATH, HOME, DOCKER_CONFIG, BUILDX_BUILDER, ACTIONS_RUNTIME_TOKEN, ACTIONS_RESULTS_URL } =
    process.env;
  execFileSync(
    "docker",
    [
      "buildx",
      "build",
      "--push",
      "--tag",
      `${image}:${tag}`,
      "--file",
      "docker/rust.Dockerfile",
      "--target",
      "prod",
      "--cache-from",
      "type=gha,version=2,scope=laravel-rust-image",
      "--cache-to",
      "type=gha,version=2,mode=max,scope=laravel-rust-image",
      ".",
    ],
    {
      cwd: source,
      stdio: "inherit",
      env: {
        PATH,
        HOME,
        DOCKER_CONFIG,
        BUILDX_BUILDER,
        ACTIONS_RUNTIME_TOKEN,
        ACTIONS_RESULTS_URL,
      },
    },
  );
}

type Target = {
  uuid: string;
  name: string;
  repository: string;
  stage: ReturnType<typeof stageName>;
  sha: string;
};

const prepare = Alchemy.Action(
  "PublishAndConfigure",
  Effect.fn(function* (target: Target) {
    const { uuid, name, repository, stage, sha } = target;
    if (name !== appName(stage) || repository !== image)
      throw new Error("Wrong Coolify target for this Rust stage");
    const data = runtime(sha, stage === "staging");
    const tag = `sha-${sha}`;
    publish(tag);
    yield* Api.updateEnvsByApplicationUuid({ uuid, data }).pipe(
      Api.Retry.none,
      Effect.provide(providers),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("30 seconds"),
      Effect.mapError(({ _tag }) => new Error(`Coolify environment sync failed (${_tag})`)),
    );
    return { tag };
  }),
);

// NOTE: waitForHealthy requires Coolify HTTP checks; the image probes both Rust and SSR.
const healthy = Alchemy.Action(
  "DockerHealth",
  Effect.fn(function* ({
    uuid,
    tag,
    deployment,
  }: {
    uuid: string;
    tag: string;
    deployment: string;
  }) {
    yield* Api.getApplication({ uuid }).pipe(
      Effect.provide(providers),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.mapError(({ _tag }) => new Error(`Coolify status read failed (${_tag})`)),
      Effect.map((app) => {
        if (app.uuid !== uuid || app.docker_registry_image_tag !== tag)
          throw new Error("Rust release changed during health check");
        return app.status === "running:healthy";
      }),
      Effect.repeat({ schedule: Schedule.spaced("5 seconds"), until: Boolean }),
      Effect.timeout("3 minutes"),
      Effect.catchTag("TimeoutError", () =>
        Effect.fail(new Error(`Deployment ${deployment} did not become healthy`)),
      ),
    );
    return { deployment };
  }),
);

export default Alchemy.Stack(
  "LudamusRustRelease",
  {
    providers,
    // NOTE: each dispatch, including a same-SHA retry, is a new release.
    state: Alchemy.inMemoryState(),
  },
  Effect.gen(function* () {
    const stage = stageName(yield* Alchemy.Stage);
    const { RUST_APP_UUID: uuid, TARGET_SHA: sha } = process.env;
    if (!uuid) throw new Error("Missing RUST_APP_UUID; provision the Rust app first");
    if (
      !sha ||
      !/^[a-f0-9]{40}$/.test(sha) ||
      !existsSync(resolve(source, "docker/rust.Dockerfile")) ||
      execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim() !== sha
    ) {
      throw new Error(
        "Rust checkout must contain docker/rust.Dockerfile and match the full requested SHA",
      );
    }
    const app = Coolify.Application.lookup({ uuid });
    const release = yield* prepare({ uuid, name: app.name, repository: app.image, stage, sha });
    const deployment = yield* Coolify.Deployment("Release", {
      applicationUuid: uuid,
      image,
      tag: release.tag,
      revision: sha,
    });
    const result = yield* healthy({ uuid, tag: release.tag, deployment: deployment.uuid });
    return { tag: release.tag, deployment: result.deployment };
  }),
);
