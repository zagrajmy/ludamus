// Prints PARITY.md: what Django serves and runs, row by row, against what this server has.
// URL patterns come from Django's own resolver (method by method where the view declares
// them) and Rust's route table in src/routes/web.rs; jobs, mails and commands come from the
// sources on both sides. Rows the sources cannot settle alone carry a verdict from
// parity-notes.mjs, and a "ported" verdict there names a marker this script finds in the
// Rust sources, or the row says so.
// usage, from laravel-rust/: node scripts/parity.mjs > PARITY.md
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { accepted, notes } from "./parity-notes.mjs";

const rust = path.resolve(import.meta.dirname, "..");
const repo = path.resolve(rust, "..");
const ludamus = path.join(repo, "src", "ludamus");

const read = (file) => readFileSync(file, "utf8");

const files = (directory, pattern) =>
  readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) {
      return name === "tests" || name === "migrations" || name === "__pycache__"
        ? []
        : files(full, pattern);
    }
    return pattern.test(name) ? [full] : [];
  });

const rustSources = files(path.join(rust, "src"), /\.rs$/).map((file) => ({
  file: path.relative(rust, file),
  text: read(file),
}));
const pythonSources = files(ludamus, /\.py$/).map((file) => ({
  file: path.relative(repo, file),
  text: read(file),
}));

const inRust = (marker) => rustSources.find(({ text }) => text.includes(marker))?.file;

// Django's resolver, walked with the test settings; a class-based view answers the
// methods it defines, a function view the ones its `require_http_methods` closure holds.
// Django's own generic views alias PUT, PATCH and DELETE (and a RedirectView every method)
// to their GET or POST; those aliases are no route of their own and are not counted.
const resolverScript = String.raw`
import json, django
django.setup()
from django.urls import URLPattern, URLResolver, get_resolver
def walk(resolver, prefix=""):
    for pattern in resolver.url_patterns:
        text = prefix + str(pattern.pattern)
        if isinstance(pattern, URLResolver):
            yield from walk(pattern, text)
        elif isinstance(pattern, URLPattern):
            yield text, pattern.callback
def declared(callback):
    stack, seen = [callback], set()
    while stack:
        function = stack.pop()
        if function is None or id(function) in seen:
            continue
        seen.add(id(function))
        code = getattr(function, "__code__", None)
        for name, cell in zip(code.co_freevars if code else (), getattr(function, "__closure__", None) or ()):
            try:
                value = cell.cell_contents
            except ValueError:
                continue
            if name == "request_method_list":
                return sorted(method.upper() for method in value)
            if callable(value):
                stack.append(value)
        stack.append(getattr(function, "__wrapped__", None))
    return None
def alias(view, name):
    owner = next(klass for klass in view.__mro__ if name in vars(klass))
    if not owner.__module__.startswith("django."):
        return False
    return name in ("put", "patch", "delete") or (owner.__name__ == "RedirectView" and name != "get")
def methods(callback):
    view = getattr(callback, "view_class", None)
    if view is not None:
        allowed = set(view.http_method_names)
        found = [name.upper() for name in ("get", "post", "put", "patch", "delete") if name in allowed and callable(getattr(view, name, None)) and not alias(view, name)]
        return found or ["GET"]
    return declared(callback) or ["ANY"]
def name(callback):
    target = getattr(callback, "view_class", None) or callback
    return target.__module__ + "." + target.__qualname__
print(json.dumps([{"pattern": p, "view": name(c), "methods": methods(c)} for p, c in walk(get_resolver())]))
`;

const environment = Object.fromEntries(
  read(path.join(repo, ".env.test"))
    .split("\n")
    .map((line) => line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value.replace(/^["']|["']$/g, "")]),
);
// PARITY_PYTHON names Django's interpreter when the checkout has no .venv of its own.
const venvPython = path.join(repo, ".venv", "bin", "python");
const python = process.env.PARITY_PYTHON ?? (existsSync(venvPython) ? venvPython : "python");
const djangoUrls = JSON.parse(
  execFileSync(python, ["-c", resolverScript], {
    cwd: repo,
    encoding: "utf8",
    env: {
      ...process.env,
      ...environment,
      DJANGO_SETTINGS_MODULE: "ludamus.edges.settings",
      PYTHONPATH: path.join(repo, "src"),
    },
    stdio: ["ignore", "pipe", "inherit"],
  }),
);

// Both sides' patterns in one shape: parameters as {}, a catch-all as {*}, no trailing slash
// (the Rust router treats a path with and without it as one route).
const shapeDjango = (pattern) =>
  `/${pattern}`
    .replace(/<path:[^>]+>|\(\?P<url>\.\*\)\$/g, "{*}")
    .replace(/<[^>]+>/g, "{}")
    .replace(/\(\?P<[^>]+>[^)]*\)/g, "{}")
    .replace(/\^|\$/g, "")
    .replace(/(.)\/$/, "$1");
const shapeRust = (pattern) =>
  pattern
    .replace(/\{\*[^}]+\}/g, "{*}")
    .replace(/\{[^}*]+\}/g, "{}")
    .replace(/(.)\/$/, "$1");

const rustRoutes = new Map();
for (const { text } of rustSources.filter(({ file }) => file.startsWith("src/routes/"))) {
  for (const [, method, pattern] of text.matchAll(
    /\.(get|post|put|patch|delete)\(\s*"(\/[^"]*)"/g,
  )) {
    const key = shapeRust(pattern);
    const methods = rustRoutes.get(key) ?? new Set();
    methods.add(method.toUpperCase());
    rustRoutes.set(key, methods);
  }
}

const noteFor = (section, key) =>
  notes.find(
    (note) =>
      note.section === section &&
      (note.match instanceof RegExp ? note.match.test(key) : note.match === key),
  );

const verdict = (section, key, automatic) => {
  if (automatic !== undefined) {
    return { status: "ported", where: automatic, reason: "" };
  }
  const note = noteFor(section, key);
  if (note === undefined) {
    return { status: "not ported", where: "", reason: "no Rust counterpart found" };
  }
  if (note.status === "ported") {
    const where = inRust(note.marker);
    return where === undefined
      ? { status: "not ported", where: "", reason: `marker \`${note.marker}\` not found in src/` }
      : { status: "ported", where, reason: note.reason ?? "" };
  }
  return { status: note.status, where: "", reason: note.reason };
};

const urlRows = djangoUrls.flatMap(({ pattern, view, methods }) => {
  const shape = shapeDjango(pattern);
  const served = rustRoutes.get(shape);
  return methods.map((method) => {
    const answers =
      served !== undefined && (method === "ANY" ? served.size > 0 : served.has(method));
    return {
      key: `${method} ${shape}`,
      detail: view.replace(/^ludamus\.gates\.web\.django\./, ""),
      ...verdict("url", `${method} ${shape}`, answers ? "src/routes/web.rs" : undefined),
    };
  });
});

const djangoText = (file) => read(path.join(ludamus, file));
const sweeps = [...djangoText("inits/sweeps.py").matchAll(/workflow="([a-z_]+)"/g)].map(
  ([, name]) => name,
);
const workflows = [
  ...djangoText("inits/dbos_scheduler.py").matchAll(
    /@DBOS\.workflow\((?:name=[^)]*)?\)\s*\ndef (\w+)/g,
  ),
].map(([, name]) => name);

// The function each `on_commit(...)` call sits in, by indentation.
const enclosing = (text, index) => {
  const before = text.slice(0, index).split("\n");
  const indent = (line) => line.match(/^\s*/)[0].length;
  const own = indent(before.at(-1));
  for (let line = before.length - 1; line >= 0; line -= 1) {
    const match = before[line].match(/^(\s*)(?:async )?def (\w+)/);
    if (match && match[1].length < own) {
      return match[2];
    }
  }
  return "<module>";
};
const hooksOf = (pattern) =>
  pythonSources.flatMap(({ file, text }) =>
    [...text.matchAll(pattern)].map((match) => `${file}:${enclosing(text, match.index)}`),
  );
const unique = (rows) => [...new Set(rows)];
const afterCommit = unique(hooksOf(/\bon_commit\(/g));
const signals = unique(
  pythonSources.flatMap(({ file, text }) => [
    ...[...text.matchAll(/(\w+)\.connect\(\s*\n?\s*(\w+)/g)].map(
      ([, signal, handler]) => `${file}:${signal}->${handler}`,
    ),
    ...[...text.matchAll(/@receiver\((\w+)/g)].map(([, signal]) => `${file}:@receiver(${signal})`),
  ]),
);

const rustSweeps = [
  ...read(path.join(rust, "src/jobs.rs")).matchAll(/Self::\w+ => "([a-z_]+)"/g),
].map(([, name]) => name);
const jobRows = [
  ...sweeps.map((name) => ({
    key: `sweep ${name}`,
    detail: "inits/sweeps.py",
    ...verdict(
      "job",
      `sweep ${name}`,
      rustSweeps.includes(name) ? "src/jobs.rs (Sweep)" : undefined,
    ),
  })),
  ...workflows.map((name) => ({
    key: `workflow ${name}`,
    detail: "inits/dbos_scheduler.py",
    ...verdict("job", `workflow ${name}`),
  })),
  ...afterCommit.map((row) => ({
    key: `on_commit ${row}`,
    detail: "",
    ...verdict("job", `on_commit ${row}`),
  })),
  ...signals.map((row) => ({
    key: `signal ${row}`,
    detail: "",
    ...verdict("job", `signal ${row}`),
  })),
];

const notificationBlock = djangoText("pacts/notifications.py").split(
  "class NotificationKind(StrEnum):",
)[1];
const kinds = [
  ...notificationBlock.split(/\n(?=\S)/)[0].matchAll(/^\s+([A-Z_]+) = auto\(\)/gm),
].map(([, name]) => name.toLowerCase());
const ringsKind = (kind) =>
  rustSources.find(
    ({ file, text }) =>
      file !== "src/admin.rs" && (text.includes(`"${kind}"`) || text.includes(`'${kind}'`)),
  )?.file;
const composers = unique(
  pythonSources
    .filter(({ file }) => !file.endsWith("links/db/django/delivery.py"))
    .flatMap(({ file, text }) =>
      [...text.matchAll(/\b(compose_mail|compose_calendar_mail|compose_as_written)\(/g)]
        .filter((match) => !text.slice(match.index - 4, match.index).endsWith("def "))
        .map((match) => `${file}:${enclosing(text, match.index)}`),
    ),
);
const mailRows = [
  ...kinds.map((kind) => ({
    key: `notification ${kind}`,
    detail: "pacts/notifications.py",
    ...verdict("mail", `notification ${kind}`, ringsKind(kind)),
  })),
  ...composers.map((row) => ({
    key: `mail ${row}`,
    detail: "",
    ...verdict("mail", `mail ${row}`),
  })),
];

const commands = files(ludamus, /\.py$/)
  .filter((file) => file.includes(`${path.sep}management${path.sep}commands${path.sep}`))
  .map((file) => path.basename(file, ".py"))
  .filter((name) => !name.startsWith("_"))
  .sort();
const commandRows = commands.map((name) => ({
  key: `command ${name}`,
  detail: "",
  ...verdict("command", name),
}));

const sections = [
  [
    "URL patterns",
    "Django's resolver, one row per method the view answers, against src/routes/web.rs.",
    urlRows,
  ],
  [
    "Scheduled and after-commit work",
    "Sweeps, DBOS workflows, `on_commit` hooks and signal receivers, against `Job` and `Sweep` in src/jobs.rs.",
    jobRows,
  ],
  [
    "Mails and notifications",
    "Every `NotificationKind` and every direct mail composer, against the Rust code that writes or sends it.",
    mailRows,
  ],
  [
    "Management commands",
    "The project's own commands (Django's stock ones are not counted).",
    commandRows,
  ],
];

const totals = (rows) => {
  const count = (status) => rows.filter((row) => row.status === status).length;
  return { ported: count("ported"), not: count("not ported"), needless: count("not needed") };
};
const cell = (text) => text.replaceAll("|", "\\|");

// Prose folded at 80 columns, as markdownlint asks.
const fold = (text, indent = "") =>
  text.split(" ").reduce(
    (lines, word) => {
      const last = lines.at(-1);
      if (last.length > indent.length && last.length + word.length + 1 > 80) {
        return [...lines, `${indent}${word}`];
      }
      lines[lines.length - 1] = last.length > indent.length ? `${last} ${word}` : `${last}${word}`;
      return lines;
    },
    [""],
  );

const out = [];
out.push("# Parity with Django");
out.push("");
out.push(
  ...fold(
    "Generated by `node scripts/parity.mjs > PARITY.md`; do not edit by hand. Verdicts the sources cannot settle live in `scripts/parity-notes.mjs`.",
  ),
);
out.push("");
out.push("| Section | ported | not ported | not needed |");
out.push("| --- | ---: | ---: | ---: |");
const all = sections.flatMap(([, , rows]) => rows);
for (const [title, , rows] of sections) {
  const { ported, not, needless } = totals(rows);
  out.push(`| ${title} | ${ported} | ${not} | ${needless} |`);
}
const sum = totals(all);
out.push(`| **All** | ${sum.ported} | ${sum.not} | ${sum.needless} |`);
for (const [title, about, rows] of sections) {
  out.push("");
  out.push(`## ${title}`);
  out.push("");
  out.push(...fold(about));
  out.push("");
  out.push("| Django | Status | Where / why |");
  out.push("| --- | --- | --- |");
  const order = { "not ported": 0, "not needed": 1, ported: 2 };
  for (const row of [...rows].sort(
    (a, b) => order[a.status] - order[b.status] || a.key.localeCompare(b.key),
  )) {
    const django = row.detail ? `\`${row.key}\` (\`${row.detail}\`)` : `\`${row.key}\``;
    const why = [row.where && `\`${row.where}\``, row.reason].filter(Boolean).join(" ");
    out.push(`| ${cell(django)} | ${row.status} | ${cell(why)} |`);
  }
}
out.push("");
out.push("## Accepted differences");
out.push("");
out.push(...fold("Behaviour that differs from Django on purpose; the owner accepted each."));
out.push("");
for (const line of accepted) {
  const [first, ...rest] = fold(`- ${line}`, "  ");
  out.push(first, ...rest);
}
process.stdout.write(`${out.join("\n")}\n`);
