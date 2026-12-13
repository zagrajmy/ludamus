import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { get, IncomingMessage } from "node:http";
import { availableParallelism } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

import { Data, Duration, Effect, Schedule, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { requireDjangoBuild } from "../harness/servers.ts";
import { sampleProcesses } from "./resources.ts";

const { values } = parseArgs({
  options: {
    connections: { default: "8", type: "string" },
    cores: { default: "all", type: "string" },
    duration: { default: "8000", type: "string" },
    lighthouse: { default: false, type: "boolean" },
    "load-only": { default: false, type: "boolean" },
    "node-cluster": { default: false, type: "boolean" },
    "node-threads": { default: false, type: "boolean" },
    only: { type: "string" },
    page: { multiple: true, type: "string" },
    repeat: { default: "1", type: "string" },
    "rust-variant": { multiple: true, type: "string" },
    "skip-report": { default: false, type: "boolean" },
  },
});

const targets = new Set(values.only?.split(",") ?? ["old", "new", "rust"]);

const repoRoot = path.resolve(import.meta.dirname, "../../..");

const nodeLaunchers = {
  cluster: { entry: "evals/benchmarks/node-cluster.ts", label: "new-cluster" },
  single: { entry: "apps/server/dist/main.js", label: "new" },
  threads: { entry: "evals/benchmarks/node-threads.ts", label: "new-threads" },
};

const nodeLauncherName = () => {
  if (values["node-threads"]) {
    return "threads";
  }

  return values["node-cluster"] ? "cluster" : "single";
};

const nodeLauncher = nodeLaunchers[nodeLauncherName()];

const experiment = path.resolve(repoRoot, "experiment");

const resultsDirectory = path.resolve(experiment, "evals/results");

const scratch = path.resolve(resultsDirectory, "raw");

const seed = path.resolve(repoRoot, "dev.e2e.sqlite3");

const venv = path.resolve(repoRoot, ".venv/bin");

mkdirSync(scratch, { recursive: true });

const machineCores = availableParallelism();

const wholeMachine = values.cores === "all";

const serverCoreCount = wholeMachine ? machineCores : Number(values.cores);

if (
  !Number.isInteger(serverCoreCount) ||
  serverCoreCount < 1 ||
  (!wholeMachine && serverCoreCount >= machineCores)
) {
  throw new Error(
    `--cores is "all" or a count that leaves at least one of the ${machineCores} cores to the load generator`
  );
}

const everyCore = `0-${machineCores - 1}`;

const serverCores = wholeMachine ? everyCore : `0-${serverCoreCount - 1}`;

const measuringCores = wholeMachine
  ? everyCore
  : `${serverCoreCount}-${machineCores - 1}`;

const onCores = (cores: string, command: string, args: readonly string[]) => [
  "-c",
  cores,
  command,
  ...args,
];

if (!existsSync(seed)) {
  throw new Error(`${seed} is missing: run \`mise run test:e2e:prep\` first`);
}

const e2eEnv = () => {
  const env: Record<string, string> = {};

  for (const rawLine of readFileSync(
    path.resolve(repoRoot, ".env.e2e"),
    "utf-8"
  ).split("\n")) {
    const line = rawLine.trim();

    if (line === "" || line.startsWith("#")) {
      continue;
    }

    const separator = line.indexOf("=");
    env[line.slice(0, separator)] = line
      .slice(separator + 1)
      .replaceAll(/^['"]|['"]$/gu, "");
  }

  return env;
};

const retargetDatabase = (port: number): string => {
  const file = path.resolve(scratch, `bench-${port}.sqlite3`);
  copyFileSync(seed, file);
  const database = new DatabaseSync(file);
  database.exec(
    `UPDATE django_site SET domain = replace(domain, 'localhost:8000', 'localhost:${port}') WHERE domain LIKE '%localhost:8000'`
  );
  database.close();

  return file;
};

class ServerNotReady extends Data.TaggedError("ServerNotReady")<{
  readonly url: string;
  readonly reason: string;
}> {}

const probeServer = (url: string) =>
  HttpClient.get(url.replace("localhost", "127.0.0.1")).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.mapError(
      (cause) => new ServerNotReady({ reason: cause.message, url })
    ),
    Effect.filterOrFail(
      (response) => response.status < 500,
      (response) =>
        new ServerNotReady({ reason: `answered ${response.status}`, url })
    )
  );

const waitForServer = async (url: string, timeoutMs: number) => {
  await Effect.runPromise(
    probeServer(url).pipe(
      Effect.retry(Schedule.spaced(Duration.millis(250))),
      Effect.timeoutOrElse({
        duration: Duration.millis(timeoutMs),
        orElse: () =>
          Effect.fail(
            new ServerNotReady({
              reason: `did not come up within ${timeoutMs} ms`,
              url,
            })
          ),
      }),
      Effect.asVoid
    )
  );
};

const runArguments = (label: string, port: number) => [
  path.resolve(experiment, "evals/benchmarks/run.ts"),
  "--label",
  label,
  "--url",
  `http://localhost:${port}`,
  "--duration",
  values.duration,
  "--connections",
  values.connections,
  ...(values.lighthouse ? ["--lighthouse"] : []),
  ...(values["load-only"] ? ["--load-only"] : []),
  ...(values.page ?? []).flatMap((page) => ["--page", page]),
];

const measureWithTheEventLoopFreeToSample = async (
  label: string,
  port: number,
  pids: Readonly<Record<string, number>>
) => {
  const finish = sampleProcesses(pids);

  const run = spawn(
    "taskset",
    onCores(measuringCores, "node", [
      ...runArguments(label, port),
      ...Object.values(pids).flatMap((pid) => ["--server-pid", String(pid)]),
    ]),
    { cwd: experiment, stdio: "inherit" }
  );

  const exit: unknown[] = await once(run, "exit");
  const [code] = exit;
  const processes = finish();

  if (code !== 0) {
    throw new Error(`benchmark run for ${label} failed`);
  }

  const file = path.resolve(resultsDirectory, `bench-${label}.json`);

  const result = Schema.decodeUnknownSync(
    Schema.Record(Schema.String, Schema.Unknown)
  )(JSON.parse(readFileSync(file, "utf-8")));

  writeFileSync(file, `${JSON.stringify({ ...result, processes }, null, 2)}\n`);
};

const stop = async (child: ReturnType<typeof spawn>) => {
  child.kill("SIGTERM");

  const exited = once(child, "exit");

  setTimeout(() => {
    child.kill("SIGKILL");
  }, 5000);

  await exited;
};

const benchOld = async (label: string) => {
  requireDjangoBuild();

  const port = 8010;
  const database = retargetDatabase(port);

  const env = {
    ...process.env,
    ...e2eEnv(),
    DB_NAME: database,
    DJANGO_SETTINGS_MODULE: "django_bench_settings",
    POSTHOG_API_KEY: "",
    PATH: `${venv}:${process.env.PATH ?? ""}`,
    PYTHONPATH: `${path.resolve(repoRoot, "src")}:${path.resolve(experiment, "evals/benchmarks")}`,
    ROOT_DOMAIN: `localhost:${port}`,
  };

  const server = spawn(
    "taskset",
    onCores(serverCores, "gunicorn", [
      "--bind",
      `127.0.0.1:${port}`,
      "--workers",
      String(serverCoreCount),
      "--threads",
      "2",
      "--worker-class",
      "gthread",
      "--log-level",
      "warning",
      "ludamus.edges.wsgi:application",
    ]),
    { cwd: repoRoot, env, stdio: ["ignore", "inherit", "inherit"] }
  );

  try {
    await waitForServer(`http://localhost:${port}/healthz/`, 60_000);
    await measureWithTheEventLoopFreeToSample(label, port, {
      server: server.pid ?? 0,
    });
  } finally {
    await stop(server);
  }
};

const benchNew = async (label: string) => {
  const port = 8011;
  const database = retargetDatabase(port);

  const env = {
    ...process.env,
    DATABASE_PATH: database,
    NODE_ENV: "production",
    PORT: String(port),
    PUBLIC_ORIGIN: `http://localhost:${port}`,
    SECRET_KEY: e2eEnv().SECRET_KEY ?? "e2e-secret-key",
  };

  const server = spawn(
    "taskset",
    onCores(serverCores, "node", [
      "--conditions=production",
      path.resolve(experiment, nodeLauncher.entry),
    ]),
    {
      cwd: experiment,
      env,
      stdio: ["ignore", "ignore", "inherit"],
    }
  );

  try {
    await waitForServer(`http://localhost:${port}/healthz/`, 60_000);
    await measureWithTheEventLoopFreeToSample(label, port, {
      server: server.pid ?? 0,
    });
  } finally {
    await stop(server);
  }
};

type RustVariant = Readonly<{ ssr: boolean; tokioWorkerThreads?: string }>;

const threadsOfGunicornsOneWorkerInBenchOld = "2";

const rustVariants = {
  "rust-csr-capped": {
    ssr: false,
    tokioWorkerThreads: threadsOfGunicornsOneWorkerInBenchOld,
  },
  "rust-ssr": { ssr: true },
  "rust-ssr-capped": {
    ssr: true,
    tokioWorkerThreads: threadsOfGunicornsOneWorkerInBenchOld,
  },
} as const satisfies Readonly<Record<string, RustVariant>>;

const rustVariantsByName = new Map<string, RustVariant>(
  Object.entries(rustVariants)
);

const rustRoot = path.resolve(repoRoot, "laravel-rust");

const inertiaSsrPort = 13_714;

const proveTheMeasuredHtmlWasRenderedAsAskedSinceSsrFallsBackSilently = async (
  port: number,
  ssr: boolean
) => {
  const request = get({
    headers: { host: `localhost:${port}` },
    host: "127.0.0.1",
    path: "/about/",
    port,
  });

  const response: unknown[] = await once(request, "response");
  const [message] = response;

  if (!(message instanceof IncomingMessage)) {
    throw new TypeError(`laravel-rust on ${port}: no response to /about/`);
  }

  let html = "";

  for await (const chunk of message) {
    html += String(chunk);
  }

  if (html.includes('data-server-rendered="true"') !== ssr) {
    throw new Error(
      `laravel-rust on ${port}: expected ${ssr ? "server" : "client"}-rendered HTML`
    );
  }
};

const benchRustVariant = async (label: string, variant: RustVariant) => {
  const port = 8012;
  const database = retargetDatabase(port);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    APP_DEBUG: "false",
    APP_ENV: "production",
    APP_KEY: `base64:${randomBytes(32).toString("base64")}`,
    APP_URL: `http://localhost:${port}`,
    // A signed-in visit follows the sphere on its first request, so read-only answers 500.
    DATABASE_URL: `sqlite://${database}?mode=rw`,
    DJANGO_SECRET_KEY: e2eEnv().SECRET_KEY ?? "e2e-secret-key",
    INERTIA_SSR: String(variant.ssr),
    LOG_LEVEL: "warn",
    SERVER_PORT: String(port),
  };

  if (variant.tokioWorkerThreads === undefined) {
    delete env.TOKIO_WORKER_THREADS;
  } else {
    env.TOKIO_WORKER_THREADS = variant.tokioWorkerThreads;
  }

  const sidecar = variant.ssr
    ? spawn("taskset", onCores(serverCores, "node", ["bootstrap/ssr/app.js"]), {
        cwd: rustRoot,
        env: { ...process.env, NODE_ENV: "production" },
        stdio: ["ignore", "ignore", "inherit"],
      })
    : undefined;

  const server = spawn(
    "taskset",
    onCores(
      serverCores,
      path.resolve(rustRoot, "target/release/zagrajmy-rust"),
      []
    ),
    {
      cwd: rustRoot,
      env,
      stdio: ["ignore", "ignore", "inherit"],
    }
  );

  try {
    if (sidecar !== undefined) {
      await waitForServer(`http://127.0.0.1:${inertiaSsrPort}/health`, 30_000);
    }

    await waitForServer(`http://localhost:${port}/up`, 60_000);
    await proveTheMeasuredHtmlWasRenderedAsAskedSinceSsrFallsBackSilently(
      port,
      variant.ssr
    );

    const pids =
      sidecar?.pid === undefined
        ? { server: server.pid ?? 0 }
        : { server: server.pid ?? 0, sidecar: sidecar.pid };

    await measureWithTheEventLoopFreeToSample(label, port, pids);
  } finally {
    await stop(server);

    if (sidecar !== undefined) {
      await stop(sidecar);
    }
  }
};

const repeats = Number(values.repeat);

const tier = `${wholeMachine ? "" : `-c${serverCoreCount}`}${values["load-only"] ? "-load" : ""}`;

const runLabel = (name: string, run: number) =>
  repeats === 1 ? `${name}${tier}` : `${name}${tier}.${run}`;

const inSequence = async <A>(
  items: readonly A[],
  step: (item: A) => Promise<void>
) => {
  await Effect.runPromise(
    Effect.forEach(
      items,
      (item) =>
        Effect.promise(async () => {
          await step(item);
        }),
      {
        discard: true,
      }
    )
  );
};

const benchRust = async (run: number) => {
  const chosen = values["rust-variant"] ?? [...rustVariantsByName.keys()];

  await inSequence(chosen, async (name) => {
    const variant = rustVariantsByName.get(name);

    if (variant === undefined) {
      throw new Error(`unknown rust variant ${name}`);
    }

    await benchRustVariant(runLabel(name, run), variant);
  });
};

const roundRobinSoASlowStretchLandsOnEveryTarget = Array.from(
  { length: repeats },
  (_, index) => index + 1
);

await inSequence(roundRobinSoASlowStretchLandsOnEveryTarget, async (run) => {
  if (targets.has("old")) {
    await benchOld(runLabel("old", run));
  }

  if (targets.has("new")) {
    await benchNew(runLabel(nodeLauncher.label, run));
  }

  if (targets.has("rust")) {
    await benchRust(run);
  }
});

if (values["skip-report"]) {
  process.exit(0);
}

const report = spawnSync(
  "node",
  [path.resolve(experiment, "evals/benchmarks/report.ts")],
  {
    cwd: experiment,
    stdio: "inherit",
  }
);

if (report.status !== 0) {
  throw new Error("report generation failed");
}
