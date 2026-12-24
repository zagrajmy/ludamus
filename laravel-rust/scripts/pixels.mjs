// Compares every screen of Django with the same screen of the Rust server, pixel by pixel.
//
// Both servers run on localhost:8000, each in its own network namespace on its own copy of
// the e2e seed (scripts/pixels/side.mjs), so the same URL, cookies and site domains hold for
// both. Chromium captures full-page screenshots with everything that moves pinned (see
// README.md, "Pixel comparison"); pixelmatch compares them.
//
// Usage:
//   node scripts/pixels.mjs /about /event/autumn-open     compare these pages
//   node scripts/pixels.mjs --all                         every GET route, variants and flows
//   node scripts/pixels.mjs --report                      rebuild report.json / report.html
//   node scripts/pixels.mjs --crops <key>                 crops of one pair's differing regions
//   node scripts/pixels.mjs --sheet <key>                 the whole pair at half size, side by side
// Options: --roles a,b  --langs en,pl  --viewports 1280x800,390x844  --themes light,dark
//          --out <dir>  --jobs <n>  --fresh (forget earlier results in the out dir)
// Needs Linux with `unshare -n` (root), the e2e seed, `npm run build:ssr` and a built server.

import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

import { comparePngs, cropPair, sheetPair } from "./pixels/compare.mjs";
import { writeReport } from "./pixels/report.mjs";
import { extraPages, resolveRoutes } from "./pixels/routes.mjs";

const rust = path.resolve(import.meta.dirname, "..");
const repo = path.resolve(rust, "..");

const flags = { paths: [] };
for (let index = 2; index < process.argv.length; index += 1) {
  const argument = process.argv[index];
  if (["--all", "--report", "--fresh"].includes(argument)) {
    flags[argument.slice(2)] = true;
  } else if (argument.startsWith("--")) {
    index += 1;
    flags[argument.slice(2)] = process.argv[index];
  } else {
    flags.paths.push(argument);
  }
}

const out = path.resolve(
  flags.out ?? process.env.PIXELS_OUT ?? path.join(rust, "storage", "pixels"),
);
const seed = process.env.PIXELS_SEED_DB ?? path.join(repo, "dev.e2e.sqlite3");
const list = (value, fallback) => (value === undefined ? fallback : value.split(","));
const ROLES = list(flags.roles, ["anonymous", "player", "organizer", "staff"]);
const LANGS = list(flags.langs, ["en", "pl"]);
const VIEWPORTS = list(flags.viewports, ["1280x800", "390x844"]);
const THEMES = list(flags.themes, ["light", "dark"]);
const JOBS = Number(flags.jobs ?? 3);
// Screenshots of differing pairs kept on disk; past it the smallest differences go first.
const KEEP_BYTES = Number(process.env.PIXELS_KEEP_MB ?? 600) * 1024 * 1024;

const resultsFile = path.join(out, "results.jsonl");

const readResults = () =>
  existsSync(resultsFile)
    ? readFileSync(resultsFile, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line))
    : [];

const latestByKey = (results) => [
  ...new Map(results.map((result) => [result.key, result])).values(),
];

const keyOf = ({ flow, lang, role, theme, url, width }) =>
  [
    url
      .replace(/^https?:\/\//, "")
      .replace(/[^a-zA-Z0-9.-]+/g, "_")
      .replace(/^_|_$/g, "") || "root",
    role,
    lang,
    width,
    theme,
    flow,
  ]
    .filter((part) => part !== undefined)
    .join("--")
    .slice(0, 180);

const variantsOf = () => {
  const variants = [];
  for (const lang of LANGS) {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        const [width, height] = viewport.split("x").map(Number);
        variants.push({ height, lang, theme, width });
      }
    }
  }
  return variants;
};

const startSide = (name) => {
  const child = spawn(
    "unshare",
    ["-n", process.execPath, path.join(import.meta.dirname, "pixels", "side.mjs"), name, out],
    {
      env: { ...process.env, PIXELS_SEED_DB: seed },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const pending = new Map();
  let next = 0;
  let ready;
  const started = new Promise((resolve, reject) => {
    ready = { reject, resolve };
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.ready) {
      ready.resolve();
    } else if (message.fatal) {
      ready.reject(new Error(`${name}: ${message.fatal}`));
    } else {
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  child.once("exit", (code) => {
    ready.reject(new Error(`the ${name} side exited with code ${code}`));
    for (const resolve of pending.values()) {
      resolve({ error: `the ${name} side exited` });
    }
  });
  const ask = (job) =>
    new Promise((resolve) => {
      next += 1;
      pending.set(next, resolve);
      child.stdin.write(`${JSON.stringify({ ...job, id: next })}\n`);
    });
  return { ask, child, started };
};

const pathOf = (url) => {
  try {
    return new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return url;
  }
};

const kept = [];
let keptBytes = 0;

const forget = (result) => {
  for (const file of [result.django?.file, result.rust?.file]) {
    if (file) {
      rmSync(file, { force: true });
    }
  }
};

const keep = (result) => {
  const bytes = statSync(result.django.file).size + statSync(result.rust.file).size;
  kept.push({ bytes, result });
  keptBytes += bytes;
  if (keptBytes <= KEEP_BYTES) {
    return;
  }
  kept.sort((a, b) => b.result.ratio - a.result.ratio);
  while (keptBytes > KEEP_BYTES && kept.length > 0) {
    const dropped = kept.pop();
    keptBytes -= dropped.bytes;
    forget(dropped.result);
    appendFileSync(resultsFile, `${JSON.stringify({ ...dropped.result, shots: false })}\n`);
  }
};

const judge = (job, django, rustSide) => {
  const result = { ...job, django, key: job.key, rust: rustSide };
  if (django.error || rustSide.error) {
    return { ...result, verdict: "error" };
  }
  result.statusDiffers = django.status !== rustSide.status;
  if (django.sha256 || rustSide.sha256) {
    result.landsElsewhere = pathOf(django.location ?? "") !== pathOf(rustSide.location ?? "");
    const same =
      django.sha256 === rustSide.sha256 && !result.statusDiffers && !result.landsElsewhere;
    return {
      ...result,
      verdict:
        django.sha256 && rustSide.sha256
          ? same
            ? "same bytes"
            : "bytes differ"
          : "one side is not a page",
    };
  }
  result.landsElsewhere = pathOf(django.finalUrl) !== pathOf(rustSide.finalUrl);
  const compared = comparePngs(django.file, rustSide.file);
  Object.assign(result, compared, { shots: compared.diffPixels > 0 });
  result.verdict = compared.diffPixels === 0 ? "identical" : "differs";
  return result;
};

const run = async () => {
  if (flags.fresh) {
    rmSync(out, { force: true, recursive: true });
  }
  mkdirSync(out, { recursive: true });
  const runFile = path.join(out, "run.json");
  const now = existsSync(runFile) ? JSON.parse(readFileSync(runFile, "utf8")).now : Date.now();
  writeFileSync(runFile, `${JSON.stringify({ now, seed })}\n`);
  const done = new Map(latestByKey(readResults()).map((result) => [result.key, result]));
  for (const result of done.values()) {
    if (result.shots && existsSync(result.django.file) && existsSync(result.rust.file)) {
      keep(result);
    }
  }

  const sides = { django: startSide("django"), rust: startSide("rust") };
  await Promise.all([sides.django.started, sides.rust.started]);
  const total = { count: 0, differs: 0, started: Date.now() };

  const pair = async (job) => {
    const key = keyOf(job);
    if (done.has(key) && !flags.paths.length) {
      return done.get(key);
    }
    const full = { ...job, key, now };
    const [django, rustSide] = await Promise.all([sides.django.ask(full), sides.rust.ask(full)]);
    const result = judge({ ...job, key }, django, rustSide);
    if (result.verdict === "identical") {
      forget(result);
    } else if (result.shots) {
      keep(result);
    }
    appendFileSync(resultsFile, `${JSON.stringify(result)}\n`);
    done.set(key, result);
    total.count += 1;
    total.differs += result.verdict === "identical" || result.verdict === "same bytes" ? 0 : 1;
    if (total.count % 25 === 0 || flags.paths.length) {
      const seconds = Math.round((Date.now() - total.started) / 1000);
      process.stdout.write(
        `${total.count} pairs, ${total.differs} not identical, ${seconds}s  ${key} ${result.verdict} ${result.ratio === undefined ? "" : (result.ratio * 100).toFixed(3) + "%"}\n`,
      );
    }
    return result;
  };

  const all = async (jobs) => {
    const results = Array.from({ length: jobs.length });
    let cursor = 0;
    const worker = async () => {
      while (cursor < jobs.length) {
        const index = cursor;
        cursor += 1;
        results[index] = await pair(jobs[index]);
      }
    };
    await Promise.all(Array.from({ length: JOBS }, worker));
    return results;
  };

  const variants = variantsOf();
  const [base, ...others] = variants;
  const rendered = (result) =>
    result.verdict !== "error" &&
    !result.django.sha256 &&
    !result.rust.sha256 &&
    (result.django.status === 200 || result.rust.status === 200) &&
    (pathOf(result.django.finalUrl) === pathOf(new URL(result.url, "http://localhost:8000").href) ||
      pathOf(result.rust.finalUrl) === pathOf(new URL(result.url, "http://localhost:8000").href));

  if (flags.paths.length > 0) {
    const jobs = flags.paths.flatMap((url) =>
      ROLES.flatMap((role) =>
        variants.map((variant) => ({ ...variant, role, template: url, url })),
      ),
    );
    await all(jobs);
  } else {
    const routes = resolveRoutes(seed);
    writeFileSync(path.join(out, "routes.json"), `${JSON.stringify(routes, null, 1)}\n`);
    const pages = routes.filter((route) => route.url !== undefined);
    process.stdout.write(`${pages.length} routes, ${routes.length - pages.length} skipped\n`);

    const probes = await all(
      pages.flatMap(({ template, url }) =>
        ROLES.map((role) => ({ ...base, probe: true, role, template, url })),
      ),
    );
    process.stdout.write(`probes done: ${probes.length}\n`);
    await all(
      probes
        .filter(rendered)
        .flatMap(({ role, template, url }) =>
          others.map((variant) => ({ ...variant, role, template, url })),
        ),
    );
    process.stdout.write("variants done\n");

    const mobile = variants.find((variant) => variant.width !== base.width) ?? base;
    await all(
      extraPages(seed).flatMap(({ expand, roles, template, url }) =>
        roles.flatMap((role) =>
          (expand ? variants : [base, mobile]).map((variant) => ({
            ...variant,
            role,
            template,
            url,
          })),
        ),
      ),
    );
    process.stdout.write("extra pages done\n");

    // One role per route for the states behind an action: the one that sees the most.
    const best = new Map();
    for (const role of ["organizer", "player", "staff", "anonymous"]) {
      for (const probe of probes) {
        if (probe.role === role && rendered(probe) && !best.has(probe.template)) {
          best.set(probe.template, probe);
        }
      }
    }
    const opened = new Set();
    const controlJobs = [];
    const controlGaps = [];
    for (const probe of best.values()) {
      const named = (controls) =>
        new Map((controls ?? []).map((control) => [`${control.role}:${control.name}`, control]));
      const django = named(probe.django.controls);
      const rustControls = named(probe.rust.controls);
      const onlyDjango = [...django.keys()].filter((name) => !rustControls.has(name));
      const onlyRust = [...rustControls.keys()].filter((name) => !django.has(name));
      if (onlyDjango.length > 0 || onlyRust.length > 0) {
        controlGaps.push({ onlyDjango, onlyRust, role: probe.role, url: probe.url });
      }
      let inPage = 0;
      for (const [name, control] of django) {
        if (!rustControls.has(name) || opened.has(control.chrome ? name : `${probe.url} ${name}`)) {
          continue;
        }
        if (!control.chrome) {
          inPage += 1;
          if (inPage > 4) {
            continue;
          }
        }
        opened.add(control.chrome ? name : `${probe.url} ${name}`);
        const step = { do: "click", name: control.name, role: control.role };
        const flow = `open ${control.name}`.replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 50);
        for (const variant of control.chrome ? [base, mobile] : [base]) {
          controlJobs.push({
            ...variant,
            flow,
            role: probe.role,
            steps: [step],
            template: `${probe.template} › open "${control.name}"`,
            url: probe.url,
          });
        }
      }
    }
    writeFileSync(path.join(out, "control-gaps.json"), `${JSON.stringify(controlGaps, null, 1)}\n`);
    await all(controlJobs);
    process.stdout.write(`opened controls done: ${controlJobs.length}\n`);

    const formJobs = [];
    for (const probe of best.values()) {
      if (!probe.django.hasForm || !probe.rust.hasForm) {
        continue;
      }
      formJobs.push({
        ...base,
        flow: "submit-empty",
        role: probe.role,
        steps: [{ do: "submitEmpty" }],
        template: `${probe.template} › submit empty`,
        url: probe.url,
      });
      if (/\/(edit|settings|profile)(\/|$)|\/multiverse\/panel$/.test(probe.url)) {
        formJobs.push({
          ...base,
          flow: "submit-as-is",
          role: probe.role,
          steps: [{ do: "submitAsIs" }],
          template: `${probe.template} › save unchanged`,
          url: probe.url,
        });
      }
    }
    await Promise.all([sides.django.ask({ kind: "reseed" }), sides.rust.ask({ kind: "reseed" })]);
    await all(formJobs);
    process.stdout.write(`form submissions done: ${formJobs.length}\n`);
  }

  for (const side of Object.values(sides)) {
    side.child.stdin.end();
  }
  await Promise.all(
    Object.values(sides).map((side) => new Promise((resolve) => side.child.once("exit", resolve))),
  );
  rmSync(path.join(out, "work"), { force: true, recursive: true });
};

const report = async () => {
  const results = latestByKey(readResults());
  const routes = existsSync(path.join(out, "routes.json"))
    ? JSON.parse(readFileSync(path.join(out, "routes.json"), "utf8"))
    : [];
  const gapsFile = path.join(out, "control-gaps.json");
  const controlGaps = existsSync(gapsFile) ? JSON.parse(readFileSync(gapsFile, "utf8")) : [];
  const summary = await writeReport({ controlGaps, out, results, routes });
  process.stdout.write(`${JSON.stringify(summary)}\n${path.join(out, "report.html")}\n`);
};

const crops = () => {
  const wanted = flags.crops ?? flags.sheet;
  const result = latestByKey(readResults()).find((candidate) => candidate.key === wanted);
  if (result === undefined || !result.shots) {
    throw new Error(`no kept screenshots for ${wanted}`);
  }
  const directory = path.join(out, "crops");
  mkdirSync(directory, { recursive: true });
  if (flags.sheet) {
    const files = sheetPair({
      djangoFile: result.django.file,
      outPrefix: path.join(directory, `${result.key}.sheet`),
      rustFile: result.rust.file,
    });
    process.stdout.write(`${files.join("\n")}\n`);
    return;
  }
  result.boxes.slice(0, Number(flags.top ?? 3)).forEach((box, index) => {
    const outFile = path.join(directory, `${result.key}.${index}.png`);
    cropPair({
      box,
      djangoFile: result.django.file,
      margin: Number(flags.margin ?? 24),
      outFile,
      rustFile: result.rust.file,
    });
    process.stdout.write(
      `${outFile}  x=${box.x} y=${box.y} ${box.width}x${box.height} ${box.pixels}px\n`,
    );
  });
};

if (flags.crops || flags.sheet) {
  crops();
} else {
  if (!flags.report) {
    await run();
  }
  await report();
}
