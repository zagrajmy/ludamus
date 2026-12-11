import { createRequire } from "node:module";
import path from "node:path";

import { Data, Effect, Predicate, Schema } from "effect";

import type { StoredCookie } from "./auth.ts";
import { startEdge } from "./edge.ts";
import type { BenchStep } from "./pages.ts";

interface Locator {
  readonly click: (options: { readonly timeout: number }) => Promise<void>;
  readonly first: () => Locator;
  readonly waitFor: (options: { readonly timeout: number }) => Promise<void>;
  readonly pressSequentially: (
    text: string,
    options: { readonly timeout: number }
  ) => Promise<void>;
}

type SerializedValue =
  | string
  | number
  | boolean
  | null
  | readonly SerializedValue[]
  | { readonly [key: string]: SerializedValue };

interface CdpSession {
  readonly send: (
    method: string,
    params: Readonly<Record<string, number | boolean>>
  ) => Promise<object>;
}

interface BrowserPage {
  readonly evaluate: (expression: string) => Promise<SerializedValue>;
  readonly getByRole: (
    role: string,
    options: {
      readonly exact?: boolean;
      readonly name: string | RegExp;
      readonly selected?: boolean;
    }
  ) => Locator;
  readonly getByTitle: (
    title: string,
    options: { readonly exact: boolean }
  ) => Locator;
  readonly goto: (
    url: string,
    options: { readonly timeout: number; readonly waitUntil: "load" }
  ) => Promise<object | null>;
  readonly keyboard: { readonly press: (key: string) => Promise<void> };
  readonly waitForLoadState: (
    state: "networkidle",
    options: { readonly timeout: number }
  ) => Promise<void>;
  readonly waitForTimeout: (milliseconds: number) => Promise<void>;
}

interface BrowserContext {
  readonly addCookies: (
    cookies: readonly {
      readonly domain: string;
      readonly name: string;
      readonly path: string;
      readonly value: string;
    }[]
  ) => Promise<void>;
  readonly addInitScript: (script: string) => Promise<void>;
  readonly newCDPSession: (page: BrowserPage) => Promise<CdpSession>;
  readonly newPage: () => Promise<BrowserPage>;
}

interface Browser {
  readonly close: () => Promise<void>;
  readonly newContext: (options: {
    readonly locale: string;
    readonly viewport: { readonly height: number; readonly width: number };
  }) => Promise<BrowserContext>;
}

interface PlaywrightLibrary {
  readonly chromium: {
    readonly launch: (options: {
      readonly proxy: { readonly bypass: string; readonly server: string };
    }) => Promise<Browser>;
  };
}

const require = createRequire(import.meta.url);

const e2ePlaywright = path.resolve(
  import.meta.dirname,
  "../../../tests/e2e/node_modules/@playwright/test"
);

const isPlaywrightLibrary = (loaded: unknown): loaded is PlaywrightLibrary =>
  Predicate.hasProperty(loaded, "chromium") &&
  Predicate.hasProperty(loaded.chromium, "launch") &&
  Predicate.isFunction(loaded.chromium.launch);

const loadPlaywright = (): PlaywrightLibrary => {
  let loaded: unknown;

  try {
    loaded = require("playwright");
  } catch {
    loaded = require(e2ePlaywright);
  }

  if (!isPlaywrightLibrary(loaded)) {
    throw new Error("playwright loaded without chromium.launch");
  }

  return loaded;
};

export const throttling = {
  compression: "gzip level 6 at a proxy in front of the server",
  cpuSlowdown: 4,
  downloadKbps: 1600,
  latencyMs: 150,
  uploadKbps: 750,
  viewport: { height: 720, width: 1280 },
} as const;

const RUNS = 3;

const STEP_TIMEOUT_MS = 4000;

const SWITCH_TIMEOUT_MS = 15_000;

const SETTLE_MS = 400;

const observersScript = `
  window.__vitals = { lcp: null, fcp: null, shifts: [], events: [] };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.__vitals.lcp = entry.startTime;
  }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.name === "first-contentful-paint") window.__vitals.fcp = entry.startTime;
    }
  }).observe({ type: "paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!entry.hadRecentInput) window.__vitals.shifts.push([entry.startTime, entry.value]);
    }
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.interactionId > 0) window.__vitals.events.push([entry.interactionId, entry.duration]);
    }
  }).observe({ type: "event", durationThreshold: 16, buffered: true });
`;

const declineConsentScript = `window.localStorage.setItem("prologue.consent", "declined");`;

const readScript = `(() => {
  const navigation = performance.getEntriesByType("navigation")[0];
  return {
    document: performance.timeOrigin,
    events: window.__vitals.events,
    fcp: window.__vitals.fcp,
    lcp: window.__vitals.lcp,
    path: window.location.pathname,
    responseStart: navigation.responseStart,
    shifts: window.__vitals.shifts,
  };
})()`;

const Reading = Schema.Struct({
  document: Schema.Finite,
  events: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite])),
  fcp: Schema.NullOr(Schema.Finite),
  lcp: Schema.NullOr(Schema.Finite),
  path: Schema.String,
  responseStart: Schema.Finite,
  shifts: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite])),
});

const SESSION_GAP_MS = 1000;

const SESSION_SPAN_MS = 5000;

export const cumulativeLayoutShift = (
  shifts: readonly (readonly [number, number])[]
): number => {
  let worst = 0;
  let windowStart = 0;
  let previous = 0;
  let sum = 0;

  for (const [time, value] of shifts) {
    const continues =
      sum > 0 &&
      time - previous < SESSION_GAP_MS &&
      time - windowStart < SESSION_SPAN_MS;

    if (continues) {
      sum += value;
    } else {
      windowStart = time;
      sum = value;
    }

    previous = time;
    worst = Math.max(worst, sum);
  }

  return worst;
};

export const interactionToNextPaint = (
  events: readonly (readonly [string, number])[]
) => {
  const worstByInteraction = new Map<string, number>();

  for (const [interaction, duration] of events) {
    worstByInteraction.set(
      interaction,
      Math.max(worstByInteraction.get(interaction) ?? 0, duration)
    );
  }

  const durations = [...worstByInteraction.values()];

  return {
    inp: durations.length === 0 ? null : Math.max(...durations),
    interactions: durations.length,
  };
};

const locate = (page: BrowserPage, step: BenchStep): Locator | null => {
  if (step.kind === "click") {
    return page
      .getByRole(step.role, {
        exact: step.exact ?? false,
        name:
          step.pattern === undefined
            ? step.name
            : new RegExp(step.pattern, "u"),
      })
      .first();
  }

  if (step.kind === "clickTitle") {
    return page.getByTitle(step.title, { exact: true }).first();
  }

  if (step.kind === "type") {
    return page.getByRole(step.role, { name: step.name }).first();
  }

  return null;
};

const perform = async (page: BrowserPage, step: BenchStep) => {
  const target = locate(page, step);

  if (step.kind === "press") {
    await page.keyboard.press(step.key);
  } else if (step.kind === "type") {
    await target?.pressSequentially(step.text, { timeout: STEP_TIMEOUT_MS });
  } else {
    await target?.click({ timeout: STEP_TIMEOUT_MS });
  }

  if (step.kind === "click" && step.selects === true) {
    await page
      .getByRole(step.role, { name: step.name, selected: true })
      .first()
      .waitFor({ timeout: SWITCH_TIMEOUT_MS });
  }

  await page.waitForTimeout(SETTLE_MS);
};

const read = async (page: BrowserPage) =>
  Schema.decodeUnknownSync(Reading)(await page.evaluate(readScript));

type PageReading = typeof Reading.Type;

class StepFailed extends Data.TaggedError("StepFailed")<{
  readonly cause: unknown;
}> {}

const performAll = async (page: BrowserPage, steps: readonly BenchStep[]) =>
  await Effect.runPromise(
    Effect.forEach(
      steps,
      (step) =>
        Effect.tryPromise({
          catch: (cause) => new StepFailed({ cause }),
          try: async () => {
            await perform(page, step);

            return await read(page);
          },
        }).pipe(Effect.orElseSucceed(() => null)),
      { concurrency: 1 }
    )
  );

const eventsAcross = (readings: readonly PageReading[]) => {
  const latestByDocument = new Map<number, PageReading["events"]>();

  for (const reading of readings) {
    latestByDocument.set(reading.document, reading.events);
  }

  return [...latestByDocument.entries()].flatMap(([document, events]) =>
    events.map(
      ([interaction, duration]) =>
        [`${document}:${interaction}`, duration] as const
    )
  );
};

const kbpsToBytesPerSecond = (kbps: number) => Math.round((kbps * 1000) / 8);

type Sample = Readonly<{
  cls: number;
  fcp: number | null;
  inp: number | null;
  interactions: number;
  lcp: number | null;
  leftPage: boolean;
  reloads: number;
  skippedSteps: number;
  ttfb: number;
}>;

const sampleOnce = async (input: {
  readonly browser: Browser;
  readonly cookies: readonly StoredCookie[];
  readonly origin: string;
  readonly steps: readonly BenchStep[];
  readonly url: string;
}): Promise<Sample> => {
  const context = await input.browser.newContext({
    locale: "en-US",
    viewport: throttling.viewport,
  });

  const host = new URL(input.origin).hostname;

  if (input.cookies.length > 0) {
    await context.addCookies(
      input.cookies.map((cookie) => ({
        domain: host,
        name: cookie.name,
        path: "/",
        value: cookie.value,
      }))
    );
  }

  await context.addInitScript(observersScript);
  await context.addInitScript(declineConsentScript);

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  await cdp.send("Network.enable", {});

  await cdp.send("Network.emulateNetworkConditions", {
    downloadThroughput: kbpsToBytesPerSecond(throttling.downloadKbps),
    latency: throttling.latencyMs,
    offline: false,
    uploadThroughput: kbpsToBytesPerSecond(throttling.uploadKbps),
  });

  await cdp.send("Emulation.setCPUThrottlingRate", {
    rate: throttling.cpuSlowdown,
  });

  await page.goto(input.url, { timeout: 120_000, waitUntil: "load" });

  try {
    await page.waitForLoadState("networkidle", { timeout: 60_000 });
  } catch {
    await page.waitForTimeout(SETTLE_MS);
  }

  await page.waitForTimeout(1000);

  const loaded = await read(page);
  const outcomes = await performAll(page, input.steps);
  const afterSteps = outcomes.filter((outcome) => outcome !== null);

  const { inp, interactions } = interactionToNextPaint(
    eventsAcross([loaded, ...afterSteps])
  );

  const sameDocument = afterSteps.filter(
    (reading) => reading.document === loaded.document
  );

  return {
    cls: cumulativeLayoutShift((sameDocument.at(-1) ?? loaded).shifts),
    fcp: loaded.fcp,
    inp,
    interactions,
    lcp: loaded.lcp,
    leftPage: afterSteps.some(
      (reading) => reading.path !== new URL(input.url).pathname
    ),
    reloads: new Set(afterSteps.map((reading) => reading.document)).size - 1,
    skippedSteps: outcomes.length - afterSteps.length,
    ttfb: loaded.responseStart,
  };
};

const median = (values: readonly (number | null)[]): number | null => {
  const present = values
    .filter((value) => value !== null)
    .toSorted((a, b) => a - b);

  if (present.length === 0) {
    return null;
  }

  return present[Math.floor((present.length - 1) / 2)] ?? null;
};

const rounded = (value: number | null) =>
  value === null ? null : Math.round(value);

export type PageVitals = Readonly<{
  cumulativeLayoutShift: number | null;
  firstContentfulPaintMs: number | null;
  interactionToNextPaintMs: number | null;
  interactions: number;
  largestContentfulPaintMs: number | null;
  leftPage: boolean;
  reloads: number;
  runs: number;
  skippedSteps: number;
  steps: number;
  throttledTtfbMs: number | null;
}>;

export const measureVitals = async (input: {
  readonly cookies: readonly StoredCookie[];
  readonly origin: string;
  readonly steps: readonly BenchStep[];
  readonly url: string;
}): Promise<PageVitals> => {
  const { chromium } = loadPlaywright();
  const edge = await startEdge();

  const browser = await chromium.launch({
    proxy: { bypass: "<-loopback>", server: edge.server },
  });

  const samples = await Effect.runPromise(
    Effect.forEach(
      Array.from({ length: RUNS }),
      () => Effect.promise(async () => await sampleOnce({ ...input, browser })),
      { concurrency: 1 }
    )
  );

  await browser.close();
  await edge.close();

  const cls = median(samples.map((sample) => sample.cls));

  return {
    cumulativeLayoutShift: cls === null ? null : Number(cls.toFixed(4)),
    firstContentfulPaintMs: rounded(median(samples.map(({ fcp }) => fcp))),
    interactionToNextPaintMs: rounded(median(samples.map(({ inp }) => inp))),
    interactions: Math.min(...samples.map((sample) => sample.interactions)),
    largestContentfulPaintMs: rounded(median(samples.map(({ lcp }) => lcp))),
    leftPage: samples.some((sample) => sample.leftPage),
    reloads: Math.max(...samples.map((sample) => sample.reloads)),
    runs: RUNS,
    skippedSteps: Math.max(...samples.map((sample) => sample.skippedSteps)),
    steps: input.steps.length,
    throttledTtfbMs: rounded(median(samples.map(({ ttfb }) => ttfb))),
  };
};
