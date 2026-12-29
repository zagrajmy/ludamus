// One side of the pixel comparison: starts Django or the Rust server on localhost:8000 on its
// own copy of the seed and answers capture jobs (JSON lines on stdin, results on stdout).
// pixels.mjs runs it inside a private network namespace, so both sides can own port 8000 and
// the same cookies, site domains and absolute URLs hold for both.
//
// Usage (from pixels.mjs only): unshare -n node side.mjs <django|rust> <out dir>

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

import { installRecorder, recordMotion } from "../motion/record.mjs";

const [side, out] = process.argv.slice(2);
const repo = path.resolve(import.meta.dirname, "../../..");
const rust = path.join(repo, "laravel-rust");
const seed = process.env.PIXELS_SEED_DB ?? path.join(repo, "dev.e2e.sqlite3");
const authDirectory = process.env.PIXELS_AUTH_DIR ?? path.join(repo, "tests", "e2e");
const seedMedia = process.env.PIXELS_MEDIA ?? path.join(repo, "src", "ludamus", "media");
const work = path.join(out, "work", side);
const database = path.join(work, "seed.sqlite3");
const media = path.join(work, "media");
const origin = "http://localhost:8000";

const ROLE_STATE = {
  anonymous: null,
  organizer: ".auth-state-manager.json",
  player: ".auth-state.json",
  staff: ".auth-state-superuser.json",
};

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

// SIOCGIFFLAGS / SIOCSIFFLAGS: a new network namespace has its loopback down, and the image
// may not carry iproute2.
const LOOPBACK_UP = `
import fcntl, socket, struct
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
flags = struct.unpack("16sH", fcntl.ioctl(s, 0x8913, struct.pack("16sH", b"lo", 0) + b"\\0" * 22)[:18])[1]
fcntl.ioctl(s, 0x8914, struct.pack("16sH", b"lo", flags | 1) + b"\\0" * 22)
`;

const bringLoopbackUp = () => {
  if (spawnSync("ip", ["link", "set", "lo", "up"]).status === 0) {
    return;
  }
  const raised = spawnSync("python3", ["-c", LOOPBACK_UP], { encoding: "utf8" });
  if (raised.status !== 0) {
    throw new Error(`cannot raise the loopback interface: ${raised.stderr}`);
  }
};

const envFile = () =>
  Object.fromEntries(
    readFileSync(path.join(repo, ".env.e2e"), "utf8")
      .split("\n")
      .map((line) => /^([A-Z0-9_]+)=(?:"(.*)"|'(.*)'|(.*))$/.exec(line.trim()))
      .filter((match) => match !== null)
      .map((match) => [match[1], match[2] ?? match[3] ?? match[4] ?? ""]),
  );

const rustBinary = () => {
  const named = process.env.PIXELS_RUST_BINARY;
  if (named) {
    return named;
  }
  const release = path.join(rust, "target", "release", "zagrajmy-rust");
  return existsSync(release) ? release : path.join(rust, "target", "debug", "zagrajmy-rust");
};

const rustEnvironment = (file) => ({
  ...process.env,
  ALLOWED_HOSTS: file.ALLOWED_HOSTS,
  APP_DEBUG: "false",
  APP_ENV: "production",
  APP_KEY: `base64:${randomBytes(32).toString("base64")}`,
  APP_URL: origin,
  AUTH0_CLIENT_ID: file.AUTH0_CLIENT_ID ?? "",
  AUTH0_CLIENT_SECRET: file.AUTH0_CLIENT_SECRET ?? "",
  AUTH0_DOMAIN: file.AUTH0_DOMAIN ?? "",
  CREDENTIALS_ENCRYPTION_KEY: file.CREDENTIALS_ENCRYPTION_KEY ?? "",
  DATABASE_URL: `sqlite://${database}?mode=rw`,
  DB_CONNECTION: "sqlite",
  DJANGO_SECRET_KEY: file.SECRET_KEY,
  ENABLE_CSP: file.ENABLE_CSP,
  ENV: file.ENV,
  INERTIA_SSR: "true",
  LOG_LEVEL: "warn",
  MAIL_FILE_DIR: path.join(work, "mail"),
  MAIL_MAILER: "file",
  MEDIA_ROOT: media,
  PARLEY_AGENT_HOST: file.PARLEY_AGENT_HOST,
  POSTHOG_API_KEY: file.POSTHOG_API_KEY,
  POSTHOG_HOST: file.POSTHOG_HOST,
  ROOT_DOMAIN: file.ROOT_DOMAIN ?? "",
  SERVER_PORT: "8000",
  SESSION_COOKIE_DOMAIN: file.SESSION_COOKIE_DOMAIN ?? "",
  SESSION_DRIVER: "file",
  STAFF_MAIL_WEBHOOK_SECRET: file.STAFF_MAIL_WEBHOOK_SECRET ?? "",
  STRIPE_CONNECT_WEBHOOK_SECRET: file.STRIPE_CONNECT_WEBHOOK_SECRET ?? "",
  STRIPE_SECRET_KEY: file.STRIPE_SECRET_KEY ?? "",
});

let children = [];

const stopServers = async () => {
  const stopping = children;
  children = [];
  await Promise.all(
    stopping.map(async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        return;
      }
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      const stopped = await Promise.race([exited.then(() => true), delay(5000, false)]);
      if (!stopped) {
        child.kill("SIGKILL");
        await exited;
      }
    }),
  );
};

const run = (command, args, options, log) => {
  const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  children.push(child);
  return child;
};

const startServers = async () => {
  rmSync(work, { force: true, recursive: true });
  mkdirSync(work, { recursive: true });
  cpSync(seed, database);
  cpSync(seedMedia, media, { recursive: true });
  const log = createWriteStream(path.join(work, "server.log"));
  const file = envFile();
  let server;
  if (side === "django") {
    const bin = path.join(repo, ".venv", "bin");
    server = run(
      path.join(bin, "django-admin"),
      ["runserver", "--insecure", "--noreload", "localhost:8000"],
      {
        cwd: repo,
        env: {
          ...process.env,
          ...file,
          DB_NAME: database,
          EMAIL_URL: `filemail://${path.join(work, "mail")}`,
          MEDIA_ROOT: media,
          PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
        },
      },
      log,
    );
  } else {
    const env = rustEnvironment(file);
    const migrated = spawnSync(rustBinary(), ["migrate", "--force"], {
      cwd: rust,
      encoding: "utf8",
      env,
    });
    if (migrated.status !== 0) {
      throw new Error(`the Rust server's migrations failed: ${migrated.stderr || migrated.stdout}`);
    }
    run(
      process.execPath,
      [path.join(rust, "bootstrap", "ssr", "app.js")],
      {
        cwd: rust,
        env: { ...process.env, NODE_ENV: "production" },
      },
      log,
    );
    server = run(rustBinary(), [], { cwd: rust, env }, log);
  }
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (server.exitCode !== null) {
      throw new Error(
        `the ${side} server exited with code ${server.exitCode}; see ${work}/server.log`,
      );
    }
    const status = await fetch(`${origin}/healthz/`, { signal: AbortSignal.timeout(5000) })
      .then((response) => response.status)
      .catch(() => 0);
    if (status === 200) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`the ${side} server did not answer /healthz/; see ${work}/server.log`);
    }
    await delay(300);
  }
};

// Runs in the page. The app shell scrolls inside a container, so a full-page screenshot would
// stop at the viewport: this is the height at which nothing is left to scroll.
const heightWithoutScrolling = () => {
  let hidden = 0;
  for (const element of document.querySelectorAll("*")) {
    if (
      element.scrollHeight <= element.clientHeight + 1 ||
      element.clientHeight < innerHeight / 2
    ) {
      continue;
    }
    const overflow = getComputedStyle(element).overflowY;
    if (overflow === "auto" || overflow === "scroll") {
      hidden = Math.max(hidden, element.scrollHeight - element.clientHeight);
    }
  }
  return Math.max(document.documentElement.scrollHeight, innerHeight + hidden);
};

// Runs in the page: true once React owns the server-rendered root (Django has no such root).
const hydrated = () => {
  const root = document.querySelector("[data-server-rendered]");
  return root === null || Object.keys(root).some((key) => key.startsWith("__reactContainer"));
};

const imagesLoaded = () => [...document.images].every((image) => image.complete);

const twoFrames = () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });

const settle = async (page) => {
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
  await page.waitForFunction(hydrated, null, { timeout: 10_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(imagesLoaded, null, { timeout: 4000 }).catch(() => {});
  await page.evaluate(twoFrames);
};

const MAX_HEIGHT = 12_000;

// NOTE: rows with `content-visibility: auto` keep a guessed height until they come into view,
// so a full-page capture of a long schedule depends on how far the capture grew. Both sides
// draw every row before the height is taken; the guess only ever spares off-screen work.
const RENDER_ALL = "*, *::before, *::after { content-visibility: visible !important; }";

const fitHeight = async (page, job) => {
  // A constructed sheet, because a page's CSP may refuse an inline <style>.
  await page.evaluate((rule) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(rule);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, RENDER_ALL);
  await page.evaluate(twoFrames);
  const wanted = Math.min(MAX_HEIGHT, await page.evaluate(heightWithoutScrolling));
  if (wanted > page.viewportSize().height) {
    await page.setViewportSize({ height: wanted, width: job.width });
    await page.evaluate(twoFrames);
  }
};

// Runs in the page: every drawn word with its place, in reading order of the markup. Two pages
// that differ by a word or by a wrapped line say so here, which a count of pixels cannot.
const drawnWords = () => {
  const words = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.parentElement?.closest("script, style, noscript, template") !== null) {
      continue;
    }
    for (const match of node.data.matchAll(/\S+/g)) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const box = range.getBoundingClientRect();
      if (box.width > 1 && box.height > 1 && node.parentElement.checkVisibility()) {
        words.push([match[0], Math.round(box.x * 10) / 10, Math.round(box.y * 10) / 10]);
      }
    }
  }
  return words;
};

// Runs in the page: what a visitor can open here, by role and accessible name.
const openables = () => {
  const found = [];
  const selector =
    'button[aria-haspopup], button[aria-expanded="false"], button[aria-controls], [role="combobox"], summary';
  for (const element of document.querySelectorAll(selector)) {
    if (element.getClientRects().length === 0 || element.disabled) {
      continue;
    }
    const name = (element.getAttribute("aria-label") ?? element.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (name === "" || name.length > 80) {
      continue;
    }
    const role =
      element.tagName === "SUMMARY" ? "summary" : (element.getAttribute("role") ?? "button");
    found.push({ chrome: element.closest("header, nav, footer") !== null, name, role });
  }
  return found;
};

// Runs in the page: the first form in the main content a person types into, tagged so the
// steps below find it again.
const tagForm = () => {
  const typed =
    'input:not([type]), input[type="text"], input[type="email"], input[type="number"], input[type="url"], input[type="datetime-local"], input[type="date"], textarea';
  const scope = document.querySelector("main") ?? document.body;
  for (const form of scope.querySelectorAll("form")) {
    if ((form.getAttribute("method") ?? "").toLowerCase() !== "post") {
      continue;
    }
    const fields = [...form.querySelectorAll(typed)].filter(
      (field) => field.getClientRects().length > 0,
    );
    if (fields.length === 0) {
      continue;
    }
    form.noValidate = true;
    form.dataset.pixelsForm = "";
    for (const field of fields) {
      field.dataset.pixelsField = "";
    }
    return true;
  }
  return false;
};

const submitForm = async (page, empty) => {
  if (!(await page.evaluate(tagForm))) {
    return "no form";
  }
  if (empty) {
    for (const field of await page.locator("[data-pixels-field]").all()) {
      await field.fill("", { timeout: 2000 }).catch(() => {});
    }
    await page.evaluate(() => {
      document.querySelector("[data-pixels-form]").noValidate = true;
    });
  }
  const submit = page
    .locator(
      '[data-pixels-form] button[type="submit"], [data-pixels-form] button:not([type]), [data-pixels-form] input[type="submit"]',
    )
    .last();
  if ((await submit.count()) === 0) {
    return "no submit button";
  }
  await submit.click({ timeout: 5000 });
  await page.waitForLoadState("load").catch(() => {});
  return null;
};

const runStep = async (page, step) => {
  if (step.do === "click") {
    const target =
      step.role === "summary"
        ? page.locator("summary", { hasText: step.name }).first()
        : page.getByRole(step.role, { exact: true, name: step.name }).first();
    await target.click({ timeout: 5000 });
    return null;
  }
  if (step.do === "submitEmpty" || step.do === "submitAsIs") {
    return await submitForm(page, step.do === "submitEmpty");
  }
  if (step.do === "press") {
    await page.keyboard.press(step.key);
    return null;
  }
  if (step.do === "goto") {
    await page.goto(new URL(step.url, origin).href, { waitUntil: "load" });
    return null;
  }
  throw new Error(`unknown step ${step.do}`);
};

const bodyOf = async (context, url) => {
  let response = await context.request.get(url, { maxRedirects: 0 });
  // Django's APPEND_SLASH answers 301 where the Rust router serves both spellings.
  const location = response.headers().location ?? "";
  if (
    [301, 308].includes(response.status()) &&
    location.split("?")[0] === `${new URL(url).pathname}/`
  ) {
    response = await context.request.get(new URL(location, url).href, { maxRedirects: 0 });
  }
  const body = await response.body();
  return {
    bytes: body.length,
    contentType: response.headers()["content-type"] ?? "",
    location: (response.headers().location ?? "").split("?")[0],
    sha256: createHash("sha256").update(body).digest("hex"),
    status: response.status(),
  };
};

const capture = async (browser, job) => {
  const state = ROLE_STATE[job.role];
  const context = await browser.newContext({
    colorScheme: job.theme,
    deviceScaleFactor: 1,
    locale: job.lang === "pl" ? "pl-PL" : "en-GB",
    // A motion job (scripts/motion.mjs) is about the animations a pixel job switches off.
    reducedMotion: job.kind === "motion" ? "no-preference" : "reduce",
    storageState: state === null ? undefined : path.join(authDirectory, state),
    timezoneId: "Europe/Warsaw",
    viewport: { height: job.height, width: job.width },
  });
  try {
    await context.addCookies([
      { domain: "localhost", name: "django_language", path: "/", value: job.lang },
    ]);
    // The namespace has no way out: anything off the machine gets one fixed answer at once.
    await context.route(
      (target) => !/(^|\.)localhost$/.test(target.hostname),
      (route) => route.fulfill({ body: "off-site", contentType: "text/plain", status: 200 }),
    );
    await context.addInitScript((theme) => {
      try {
        localStorage.setItem("theme", theme);
      } catch {
        // NOTE: opaque origins (about:blank) have no storage.
      }
    }, job.theme);
    const url = new URL(job.url, origin).href;
    if (job.kind === "fetch") {
      return await bodyOf(context, url);
    }
    if (job.kind === "motion") {
      await context.addInitScript(installRecorder, {
        roleless: job.roleless === true,
        scope: job.scope ?? null,
      });
    }
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.message).slice(0, 300)));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
        errors.push(message.text().slice(0, 300));
      }
    });
    page.on("response", (answer) => {
      if (answer.status() >= 400 && answer.url() !== page.url()) {
        errors.push(
          `${answer.status()} ${answer.request().method()} ${answer.url().slice(0, 200)}`,
        );
      }
    });
    page.on("requestfailed", (request) => {
      errors.push(
        `${request.failure()?.errorText} ${request.method()} ${request.url().slice(0, 200)}`,
      );
    });
    await page.clock.setFixedTime(new Date(job.now));
    let response;
    try {
      response = await page.goto(url, { timeout: 45_000, waitUntil: "load" });
    } catch (error) {
      // A download, or a redirect off the machine: the answer itself is what gets compared.
      if (/Download is starting|net::ERR_/.test(String(error))) {
        return await bodyOf(context, url);
      }
      throw error;
    }
    const contentType = response?.headers()["content-type"] ?? "";
    if (!contentType.includes("text/html")) {
      return await bodyOf(context, url);
    }
    await settle(page);
    if (job.kind === "motion") {
      return {
        ...(await recordMotion(page, job, { runStep, settle })),
        errors: errors.slice(0, 5),
      };
    }
    let stepProblem = null;
    for (const step of job.steps ?? []) {
      stepProblem = await runStep(page, step).catch(
        (error) => String(error.message).split("\n")[0],
      );
      if (stepProblem !== null) {
        break;
      }
      await settle(page);
    }
    const controls = job.probe ? await page.evaluate(openables) : undefined;
    const hasForm = job.probe ? await page.evaluate(tagForm) : undefined;
    await fitHeight(page, job);
    const file = path.join(out, "shots", `${job.key}.${side}.png`);
    await page.screenshot({ animations: "disabled", caret: "hide", fullPage: true, path: file });
    writeFileSync(
      path.join(out, "words", `${job.key}.${side}.json`),
      JSON.stringify(await page.evaluate(drawnWords)),
    );
    return {
      contentType,
      controls,
      errors: errors.slice(0, 5),
      file,
      finalUrl: page.url(),
      hasForm,
      status: response?.status() ?? 0,
      stepProblem,
      title: await page.title(),
    };
  } finally {
    await context.close();
  }
};

const main = async () => {
  bringLoopbackUp();
  mkdirSync(path.join(out, "shots"), { recursive: true });
  mkdirSync(path.join(out, "words"), { recursive: true });
  await startServers();
  let browser = await chromium.launch({ args: ["--no-proxy-server"] });
  send({ ready: true });
  for await (const line of createInterface({ input: process.stdin })) {
    const job = JSON.parse(line);
    if (job.kind === "reseed") {
      await stopServers();
      await startServers();
      send({ id: job.id, reseeded: true });
      continue;
    }
    if (!browser.isConnected()) {
      browser = await chromium.launch({ args: ["--no-proxy-server"] });
    }
    void capture(browser, job)
      .then((result) => send({ id: job.id, ...result }))
      .catch((error) => send({ error: String(error.message).split("\n")[0], id: job.id }));
  }
  await browser.close();
  await stopServers();
};

main().catch(async (error) => {
  send({ fatal: String(error.message) });
  await stopServers();
  process.exit(1);
});
