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
// The same, for a call rustfmt may have spread over lines.
const unspaced = (text) => text.replace(/\s+/g, "").replaceAll(",)", ")");
const inRustSpaced = (marker) =>
  rustSources.find(({ text }) => unspaced(text).includes(unspaced(marker)))?.file;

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

// Django's admin, walked the same way: every registered model, what its change form lets
// staff edit (the inline models' fields too), whether staff may add and delete, and the
// actions on its list. `delete_selected` is the delete row. A model staff may only read gets a
// row for finding a record.
const adminScript = String.raw`
import json, django
django.setup()
from types import SimpleNamespace
from django.contrib import admin
from django.urls import get_resolver
get_resolver().url_patterns
class Staff:
    is_active = is_staff = is_superuser = True
    def has_perm(self, *args, **kwargs): return True
    def has_module_perms(self, *args): return True
request = SimpleNamespace(user=Staff(), GET={}, POST={}, method="GET", META={})
def editable(model_admin, inline):
    form = model_admin.get_formset(request, None).form if inline else model_admin.get_form(request, None)
    readonly = set(model_admin.get_readonly_fields(request, None))
    return [name for name in form.base_fields if name not in readonly and name not in ("DELETE", "id")]
rows = []
for model, model_admin in admin.site._registry.items():
    name = model.__name__
    changes = model_admin.has_change_permission(request, None)
    rows.append({"key": f"{name} list", "detail": model._meta.db_table})
    if model_admin.has_add_permission(request):
        rows.append({"key": f"{name} add", "detail": model._meta.db_table})
    if changes:
        rows += [{"key": f"{name} change {field}", "detail": model._meta.db_table} for field in editable(model_admin, False)]
    for inline in model_admin.get_inline_instances(request, None):
        rows += [{"key": f"{name} inline {inline.model.__name__}.{field}", "detail": inline.model._meta.db_table} for field in editable(inline, True)]
    if model_admin.has_delete_permission(request, None):
        rows.append({"key": f"{name} delete", "detail": model._meta.db_table})
    rows += [{"key": f"{name} action {action}", "detail": model._meta.db_table} for action, _ in model_admin.get_action_choices(request, ()) if action and action != "delete_selected"]
print(json.dumps(rows))
`;

const djangoAdmin = JSON.parse(
  execFileSync(python, ["-c", adminScript], {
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

// Every foreign key Django's `Collector` follows when an account is deleted: the keys to the
// user table, and on down through each key that cascades.
const cascadeScript = String.raw`
import json, django
django.setup()
from django.apps import apps
links = {}
for model in apps.get_models(include_auto_created=True):
    for field in model._meta.concrete_fields:
        if field.is_relation and field.related_model is not None:
            links.setdefault(field.related_model._meta.db_table, []).append((model._meta.db_table, field.column, field.remote_field.on_delete.__name__))
rows, seen, pending = [], set(), ["user"]
while pending:
    parent = pending.pop()
    if parent in seen:
        continue
    seen.add(parent)
    for table, column, on_delete in links.get(parent, []):
        rows.append({"table": table, "column": column, "parent": parent, "on_delete": on_delete})
        if on_delete == "CASCADE":
            pending.append(table)
print(json.dumps(rows))
`;
const djangoCascade = JSON.parse(
  execFileSync(python, ["-c", cascadeScript], {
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

// A route or a variable can exist with the work behind it missing: a "not ported" note
// overrides what the sources find.
const verdict = (section, key, automatic) => {
  const note = noteFor(section, key);
  if (automatic !== undefined && note?.status !== "not ported") {
    return { status: "ported", where: automatic, reason: "" };
  }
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

// A "ported" admin verdict names the MCP tool; parity.mjs finds it in the tool table.
const adminRows = djangoAdmin
  .map(({ key, detail }) => ({
    key: `admin ${key}`,
    detail,
    ...verdict("admin", `admin ${key}`),
  }))
  .map((row) =>
    row.reason === "no Rust counterpart found" ? { ...row, reason: "no MCP tool does it" } : row,
  );

const cascadeRows = djangoCascade.map(({ table, column, parent, on_delete }) => {
  const key = `cascade ${table}.${column} -> ${parent}`;
  if (on_delete === "DO_NOTHING") {
    return { key, detail: on_delete, ...verdict("cascade", key) };
  }
  const variant = { CASCADE: "Cascade", SET_NULL: "SetNull" }[on_delete] ?? on_delete;
  const marker = `link("${table}", "${column}", "${parent}", OnDelete::${variant})`;
  return { key, detail: on_delete, ...verdict("cascade", key, inRustSpaced(marker)) };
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
  ...read(path.join(rust, "src/jobs/kinds.rs")).matchAll(/Self::\w+ => "([a-z_]+)"/g),
].map(([, name]) => name);
const jobRows = [
  ...sweeps.map((name) => ({
    key: `sweep ${name}`,
    detail: "inits/sweeps.py",
    ...verdict(
      "job",
      `sweep ${name}`,
      rustSweeps.includes(name) ? "src/jobs/kinds.rs (Sweep)" : undefined,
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

// Service methods: every `services.<service>.<method>(` a view, MCP tool or middleware calls.
// A method is reached through its callers, so it stands where they stand: a view by its URL rows
// above, an MCP tool by its name among Rust's tools, and a helper by whoever calls it in turn.
const topLevel = (file, text) => {
  const starts = [...text.matchAll(/^(class|(?:async )?def) (\w+)/gm)];
  return starts.map((match, index) => ({
    file,
    name: match[2],
    kind: match[1] === "class" ? "class" : "def",
    start: match.index,
    body: text.slice(match.index, starts[index + 1]?.index ?? text.length),
  }));
};
const gateSources = pythonSources.filter(({ file }) =>
  /^src\/ludamus\/(gates|inits)\//.test(file.replaceAll(path.sep, "/")),
);
const owners = gateSources.flatMap(({ file, text }) => topLevel(file, text));
const urlRowsByView = new Map();
for (const row of urlRows) {
  urlRowsByView.set(row.detail, [...(urlRowsByView.get(row.detail) ?? []), row]);
}
const viewName = (owner) =>
  `${owner.file
    .replaceAll(path.sep, "/")
    .replace(/^src\/ludamus\/gates\/web\/django\//, "")
    .replace(/\.py$/, "")
    .replaceAll("/", ".")}.${owner.name}`;
const rustTools = new Set(
  [...read(path.join(rust, "src/mcp/tools/mod.rs")).matchAll(/^\s*"([a-z_]+)" =>/gm)].map(
    ([, name]) => name,
  ),
);
const entriesOf = (owner, seen = new Set()) => {
  if (seen.has(owner)) {
    return [];
  }
  seen.add(owner);
  const rows = urlRowsByView.get(viewName(owner));
  if (rows !== undefined) {
    return rows.map(({ key, status }) => ({ entry: key, status }));
  }
  const tool = owner.kind === "class" ? owner.body.match(/^\s+name = "([a-z_]+)"$/m) : null;
  if (tool !== null && owner.file.includes(`gates${path.sep}mcp`)) {
    return [{ entry: `MCP ${tool[1]}`, status: rustTools.has(tool[1]) ? "ported" : "not ported" }];
  }
  const called = new RegExp(String.raw`\b${owner.name}\b`);
  return owners
    .filter((other) => other !== owner && called.test(other.body))
    .flatMap((caller) => entriesOf(caller, seen));
};
const serviceCalls = new Map();
for (const owner of owners) {
  for (const [, service, method] of owner.body.matchAll(/services\.([a-z_]+)\.([a-z_]+)\(/g)) {
    const key = `${service}.${method}`;
    serviceCalls.set(key, [...(serviceCalls.get(key) ?? []), owner]);
  }
}
const methodVerdict = (key, callers) => {
  if (noteFor("service", key) !== undefined) {
    return verdict("service", key);
  }
  const entries = [
    ...new Map(
      unique(callers)
        .flatMap((caller) => entriesOf(caller))
        .map((entry) => [entry.entry, entry]),
    ).values(),
  ];
  const ported = entries.filter(({ status }) => status === "ported");
  const others = (list) => (list.length > 1 ? ` and ${list.length - 1} more` : "");
  if (ported.length > 0) {
    return { status: "ported", where: ported[0].entry, reason: `reached${others(ported)}` };
  }
  if (entries.length > 0 && entries.every(({ status }) => status === "not needed")) {
    return {
      status: "not needed",
      where: "",
      reason: `only \`${entries[0].entry}\`${others(entries)} reaches it`,
    };
  }
  if (entries.length > 0) {
    return {
      status: "not ported",
      where: "",
      reason: `its callers are not ported: \`${entries[0].entry}\`${others(entries)}`,
    };
  }
  return verdict("service", key);
};
const serviceRows = [...serviceCalls].map(([key, callers]) => ({
  key: `services.${key}`,
  detail: "",
  ...methodVerdict(key, callers),
}));

// Settings read from the environment. src/django_env.rs names the ones Rust refuses
// (`NOT_PORTED`) and the ones that have no job here (`UNUSED`); any other is ported where the
// Rust code reads the variable.
const settingsText = djangoText("edges/settings.py");
const schema = settingsText.slice(
  settingsText.indexOf("environ.Env("),
  settingsText.indexOf("\n)\n", settingsText.indexOf("environ.Env(")),
);
const settingNames = unique([
  ...[...schema.matchAll(/^\s+([A-Z][A-Z0-9_]+)=\(/gm)].map(([, name]) => name),
  ...[...settingsText.matchAll(/env(?:\.\w+)?\(\s*"([A-Z][A-Z0-9_]+)"/g)].map(([, name]) => name),
]).sort();
const djangoEnv = read(path.join(rust, "src/django_env.rs"));
const listed = (list) =>
  new Map(
    [
      ...djangoEnv
        .slice(djangoEnv.indexOf(`const ${list}`))
        .split("];")[0]
        .matchAll(/\(\s*"([A-Z0-9_]+)",\s*"([^"]+)",?\s*\)/g),
    ].map(([, name, why]) => [name, why]),
  );
const refused = listed("NOT_PORTED");
const unused = listed("UNUSED");
const readsSetting = (name) =>
  rustSources.find(
    ({ file, text }) => file !== path.join("src", "django_env.rs") && text.includes(`"${name}"`),
  )?.file ?? (djangoEnv.includes(`"${name}"`) ? "src/django_env.rs" : undefined);
const settingRows = settingNames.map((name) => {
  const key = `setting ${name}`;
  if (refused.has(name)) {
    return { key, detail: "", status: "not ported", where: "", reason: refused.get(name) };
  }
  if (unused.has(name)) {
    return { key, detail: "", status: "not needed", where: "", reason: unused.get(name) };
  }
  return { key, detail: "", ...verdict("setting", key, readsSetting(name)) };
});

// Outbound integrations: every module that imports an HTTP, mail or cloud client.
const clients =
  /^(?:import|from) (requests|urllib3|httpx|stripe|smtplib|authlib|google\.oauth2|google\.auth|googleapiclient|posthog|opentelemetry\.exporter\.\w+|storages|urllib\.request)\b/gm;
const outboundRows = pythonSources
  .map(({ file, text }) => ({
    file: file.replaceAll(path.sep, "/").replace(/^src\/ludamus\//, ""),
    packages: unique([...text.matchAll(clients)].map(([, name]) => name.split(".")[0])),
  }))
  .filter(({ packages }) => packages.length > 0)
  .map(({ file, packages }) => ({
    key: `outbound ${file}`,
    detail: packages.join(", "),
    ...verdict("outbound", `outbound ${file}`),
  }));

const sections = [
  [
    "URL patterns",
    "Django's resolver, one row per method the view answers, against src/routes/web.rs.",
    urlRows,
  ],
  [
    "Scheduled and after-commit work",
    "Sweeps, DBOS workflows, `on_commit` hooks and signal receivers, against `Job` and `Sweep` in src/jobs/kinds.rs.",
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
  [
    "Service methods",
    "Each `services.<service>.<method>` a view, MCP tool or middleware calls, standing where its callers stand: a view by its URL rows, an MCP tool by its name in src/mcp/tools/mod.rs, a helper by whoever calls it.",
    serviceRows,
  ],
  [
    "Settings",
    "Every variable edges/settings.py reads from the environment, against the Rust code that reads it; src/django_env.rs names those Rust refuses or has no use for.",
    settingRows,
  ],
  [
    "Django admin",
    "Every model registered in Django's admin: finding a record, adding one, each field its change form lets staff edit (inline models too), deleting, and each action, against the MCP tool that does it on the maintainer endpoint.",
    adminRows,
  ],
  [
    "Account deletion cascade",
    "Every foreign key Django's `Collector` follows from a deleted account, with its `on_delete`, against `LINKS` in src/account_deletion.rs.",
    cascadeRows,
  ],
  [
    "Outbound integrations",
    "Every Django module that imports an HTTP, mail or cloud client, against the Rust module that makes the same calls.",
    outboundRows,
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
const adminPages = all.filter(
  (row) => row.status === "not needed" && (row.reason ?? "").startsWith("Django admin:"),
).length;
out.push("");
out.push(
  ...fold(
    `A row is one thing Django has: a route and method, a job, a mail, a command, a service method, a setting, an admin action, a cascade link or an outbound call. "ported" means its counterpart exists here. It does not mean the counterpart behaves the same: the Playwright suite and code review check behaviour, and RELEASE.md lists what a review left open. Of the ${sum.needless} rows not needed, ${adminPages} are pages of the Django admin, whose work goes through the MCP tools. The chat Worker stays on Cloudflare Workers as it is; its code is not a row here.`,
  ),
);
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
