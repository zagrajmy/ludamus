import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { Effect } from "effect";

import { cookieHeaderFor, storedCookies } from "./auth.ts";
import { runLighthouse } from "./lighthouse.ts";
import { measureLoad } from "./load.ts";
import { benchPages, pageUrl } from "./pages.ts";
import type { BenchPage } from "./pages.ts";
import { measurePageWeight } from "./pageweight.ts";
import { treeCpuSeconds } from "./resources.ts";
import { measureVitals, throttling } from "./vitals.ts";

const { values } = parseArgs({
  options: {
    connections: { default: "8", type: "string" },
    duration: { default: "8000", type: "string" },
    label: { type: "string" },
    lighthouse: { default: false, type: "boolean" },
    "load-only": { default: false, type: "boolean" },
    out: { type: "string" },
    page: { multiple: true, type: "string" },
    "server-pid": { multiple: true, type: "string" },
    url: { default: "http://localhost:8000", type: "string" },
  },
});

const { label } = values;

if (label === undefined) {
  throw new Error("--label old|new is required");
}

const origin = values.url.replace(/\/$/u, "");

const resultsDirectory =
  values.out ?? path.resolve(import.meta.dirname, "../results");

mkdirSync(resultsDirectory, { recursive: true });

const started = new Date().toISOString();

const serverPids = (values["server-pid"] ?? []).map(Number);

const warmupRequests = 5;

const measurePage = async (page: BenchPage) => {
  const url = pageUrl(origin, page);
  const cookie = cookieHeaderFor(page.authState);
  process.stdout.write(`${label}: ${page.label} ${page.path}\n`);

  const cpuBefore = treeCpuSeconds(serverPids);

  const measured = await measureLoad({
    connections: Number(values.connections),
    cookie,
    durationMs: Number(values.duration),
    url,
    warmupRequests,
  });

  const serverCpuMsPerRequest =
    serverPids.length === 0
      ? null
      : ((treeCpuSeconds(serverPids) - cpuBefore) * 1000) /
        (measured.requests + warmupRequests);

  const load = { ...measured, serverCpuMsPerRequest };

  if (values["load-only"]) {
    process.stdout.write(
      `  ttfb p50 ${load.ttfbMs.p50.toFixed(1)}ms, ${load.requestsPerSecond.toFixed(0)} req/s, ${serverCpuMsPerRequest?.toFixed(1) ?? "?"} ms of server CPU per request\n`
    );

    return { ...page, load };
  }

  const weight = await measurePageWeight(
    url,
    storedCookies(page.authState),
    origin
  );

  const vitals = await measureVitals({
    cookies: storedCookies(page.authState),
    origin,
    steps: page.steps,
    url,
  });

  const lighthouse = values.lighthouse ? runLighthouse(url, cookie) : null;

  process.stdout.write(
    `  ttfb p50 ${load.ttfbMs.p50.toFixed(1)}ms p95 ${load.ttfbMs.p95.toFixed(1)}ms, ${load.requestsPerSecond.toFixed(0)} req/s, ${serverCpuMsPerRequest?.toFixed(1) ?? "?"} ms of server CPU per request, ${weight.transferBytes} bytes over ${weight.requests} requests, status ${weight.status}\n`
  );
  process.stdout.write(
    `  throttled: LCP ${vitals.largestContentfulPaintMs}ms, CLS ${vitals.cumulativeLayoutShift}, INP ${vitals.interactionToNextPaintMs}ms over ${vitals.interactions} interactions (${vitals.skippedSteps} of ${vitals.steps} steps skipped)\n`
  );

  return { ...page, lighthouse, load, vitals, weight };
};

const pages = await Effect.runPromise(
  Effect.forEach(
    benchPages.filter(
      (page) =>
        values.page === undefined ||
        values.page.some((wanted) => page.label.includes(wanted))
    ),
    (page) => Effect.promise(async () => await measurePage(page)),
    { concurrency: 1 }
  )
);

const output = { label, origin, pages, started, throttling };

const file = path.resolve(resultsDirectory, `bench-${label}.json`);

writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`);

process.stdout.write(`wrote ${file}\n`);
