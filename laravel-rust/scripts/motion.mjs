// Motion parity with Django: opens and closes each animated control on Django and on this
// server and compares what the browser really animated (element.getAnimations(): which
// transitions and keyframes, on what, for how long, with what easing, over which properties,
// and whether the element was still shown while its exit ran).
//
//   npm run motion                      every scenario of scripts/motion/scenarios.mjs
//   npm run motion -- dialog menu       only these
//   npm run motion -- --css             only the stylesheet check
//
// Needs what `npm run pixels` needs (root, the e2e seed, `npm run build:ssr`, a built server);
// PIXELS_SEED_DB, PIXELS_AUTH_DIR, PIXELS_MEDIA and PIXELS_RUST_BINARY mean the same here.
// Writes storage/motion/report.json (`--out` or MOTION_OUT moves it) and exits 1 when a
// scenario differs, a step could not be played, or a copied stylesheet has drifted.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

import { KNOWN_CSS_DIFFERENCES, SCENARIOS } from "./motion/scenarios.mjs";

const rust = path.resolve(import.meta.dirname, "..");
const repo = path.resolve(rust, "..");
const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const out = path.resolve(
  outAt === -1 ? (process.env.MOTION_OUT ?? path.join(rust, "storage", "motion")) : args[outAt + 1],
);
const wanted = args.filter((arg, at) => !arg.startsWith("--") && at !== outAt + 1);
const seed = process.env.PIXELS_SEED_DB ?? path.join(repo, "dev.e2e.sqlite3");
// The instant pixels.mjs pins the browser clock to.
const NOW = "2026-05-04T10:00:00+02:00";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** Every stylesheet here with a namesake in Django's client, and whether the two are the same. */
const checkStylesheets = () => {
  const django = path.join(repo, "src", "ludamus", "client", "src");
  const here = path.join(rust, "resources", "css");
  const namesakes = new Map(
    readdirSync(django, { recursive: true })
      .filter((file) => file.endsWith(".css"))
      .map((file) => [path.basename(file), path.join(django, file)]),
  );
  const copies = [];
  for (const name of readdirSync(here)
    .filter((file) => file.endsWith(".css"))
    .sort()) {
    const original = namesakes.get(name);
    if (original === undefined) {
      continue;
    }
    const [theirs, ours] = [
      readFileSync(original, "utf8"),
      readFileSync(path.join(here, name), "utf8"),
    ];
    const known = KNOWN_CSS_DIFFERENCES[name];
    const pin = sha256(`${theirs}\0${ours}`);
    let state = "same";
    if (theirs !== ours) {
      state = known?.pin === pin ? "differs, known" : "differs";
    }
    copies.push({ name, pin: theirs === ours ? undefined : pin, reason: known?.reason, state });
  }
  return copies;
};

const startSide = (name) => {
  const child = spawn(
    "unshare",
    ["-n", process.execPath, path.join(import.meta.dirname, "pixels", "side.mjs"), name, out],
    { env: { ...process.env, PIXELS_SEED_DB: seed }, stdio: ["pipe", "pipe", "inherit"] },
  );
  const pending = new Map();
  let next = 0;
  const started = new Promise((resolve, reject) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const message = JSON.parse(line);
      if (message.ready) {
        resolve();
      } else if (message.fatal) {
        reject(new Error(`${name}: ${message.fatal}`));
      } else {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      }
    });
    child.once("exit", (code) => {
      reject(new Error(`the ${name} side exited with code ${code}`));
      for (const answer of pending.values()) answer({ error: `the ${name} side exited` });
    });
  });
  const ask = (job) =>
    new Promise((resolve) => {
      next += 1;
      pending.set(next, resolve);
      child.stdin.write(`${JSON.stringify({ ...job, id: next })}\n`);
    });
  return { ask, started, stop: () => child.stdin.end() };
};

// What must be equal for a control to count as migrated: not the frame count, which is timing.
const signature = (animation, anyPhase) =>
  [
    anyPhase ? "*" : animation.phase,
    animation.target,
    animation.kind,
    animation.name,
    `${animation.duration}ms`,
    `+${animation.delay}ms`,
    animation.easing,
    `[${animation.properties}]`,
    animation.shownThroughout ? "shown" : "hidden-before-end",
  ].join(" | ");

// "load" is the page arriving, before the control is touched: it counts only for a scenario
// whose control animates on arrival (`load: true`). `anyPhase` is for one that a full page
// load shows on Django and an in-place visit shows here.
const compare = (django, rustSide, scenario) => {
  const [theirs, ours] = [django, rustSide].map(
    (side) =>
      new Set(
        (side.animations ?? [])
          .filter((animation) => scenario.load || scenario.anyPhase || animation.phase !== "load")
          .map((animation) => signature(animation, scenario.anyPhase)),
      ),
  );
  return {
    onlyDjango: [...theirs].filter((line) => !ours.has(line)).sort(),
    onlyRust: [...ours].filter((line) => !theirs.has(line)).sort(),
    same: [...theirs].filter((line) => ours.has(line)).sort(),
  };
};

const main = async () => {
  mkdirSync(out, { recursive: true });
  const stylesheets = checkStylesheets();
  for (const sheet of stylesheets) {
    console.log(
      `css ${sheet.state.padEnd(15)} ${sheet.name}${sheet.reason ? `  (${sheet.reason})` : ""}`,
    );
  }
  const drifted = stylesheets.filter((sheet) => sheet.state === "differs");
  for (const sheet of drifted) {
    console.error(`css ${sheet.name} differs from Django's copy; pin ${sheet.pin}`);
  }
  if (args.includes("--css")) {
    process.exit(drifted.length > 0 ? 1 : 0);
  }
  const scenarios = SCENARIOS.filter(
    (scenario) => wanted.length === 0 || wanted.includes(scenario.id),
  );
  if (!existsSync(seed)) {
    throw new Error(`no seed at ${seed}; run mise run test:e2e:prep or set PIXELS_SEED_DB`);
  }
  const sides = { django: startSide("django"), rust: startSide("rust") };
  await Promise.all([sides.django.started, sides.rust.started]);
  const results = [];
  for (const scenario of scenarios) {
    const [width, height] = scenario.viewport.split("x").map(Number);
    const job = {
      height,
      key: `motion-${scenario.id}`,
      kind: "motion",
      lang: "en",
      now: NOW,
      phases: scenario.phases,
      scope: scenario.scope,
      role: scenario.role,
      roleless: scenario.roleless,
      theme: "light",
      url: scenario.url,
      width,
    };
    // A fresh seed for each: a scenario that saves or deletes must not change the next one.
    await Promise.all([sides.django.ask({ kind: "reseed" }), sides.rust.ask({ kind: "reseed" })]);
    const [django, rustSide] = await Promise.all([sides.django.ask(job), sides.rust.ask(job)]);
    const difference = compare(django, rustSide, scenario);
    const problems = [
      ...(django.error ? [`django: ${django.error}`] : []),
      ...(rustSide.error ? [`rust: ${rustSide.error}`] : []),
      ...(django.problems ?? []).map((problem) => `django: ${problem}`),
      ...(rustSide.problems ?? []).map((problem) => `rust: ${problem}`),
    ];
    const equal = difference.onlyDjango.length === 0 && difference.onlyRust.length === 0;
    const still = difference.same.length === 0 && equal;
    let state = "equal";
    if (problems.length > 0) {
      state = "not played";
    } else if (!equal) {
      state = scenario.known ? "differs, known" : "differs";
    } else if (still) {
      state = "equal, no motion";
    }
    results.push({
      ...difference,
      css: scenario.css,
      django,
      id: scenario.id,
      problems,
      rust: rustSide,
      state,
    });
    console.log(
      `${state.padEnd(16)} ${scenario.id.padEnd(14)} same ${difference.same.length}, only Django ${difference.onlyDjango.length}, only Rust ${difference.onlyRust.length}`,
    );
    if (scenario.known && !equal) console.log(`    known: ${scenario.known}`);
    for (const line of problems) console.log(`    ! ${line}`);
    for (const line of difference.onlyDjango) console.log(`    - django  ${line}`);
    for (const line of difference.onlyRust) console.log(`    + rust    ${line}`);
  }
  sides.django.stop();
  sides.rust.stop();
  writeFileSync(
    path.join(out, "report.json"),
    `${JSON.stringify({ results, stylesheets }, null, 2)}\n`,
  );
  console.log(path.join(out, "report.json"));
  const failed =
    results.some((result) => result.state === "differs" || result.state === "not played") ||
    drifted.length > 0;
  process.exit(failed ? 1 : 0);
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
