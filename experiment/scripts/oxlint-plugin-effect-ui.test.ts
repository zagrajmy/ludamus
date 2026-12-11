import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import plugin from "./oxlint-plugin-effect-ui.ts";

RuleTester.describe = (text, fn) => {
  describe(text, fn);
};

RuleTester.it = (text, fn) => {
  it(text, fn);
};

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" }, sourceType: "module" },
});

const ruleOf = (name: string) => {
  const rule = plugin.rules[name];

  if (rule === undefined) {
    throw new Error(`effect-ui has no rule ${name}`);
  }

  return rule;
};

const component = (body: string) => `
import { Effect, Schema } from "effect";
import { Html } from "effect/ui/html";

export const Island = Html.component({
  name: "Island",
  model: Schema.Struct({ items: Schema.Array(Schema.String) }),
  message: Schema.Never,
}).make(${body});
`;

tester.run("pure-component-functions", ruleOf("pure-component-functions"), {
  invalid: [
    {
      code: component(`{
  init: () => ({ items: [window.location.hash] }),
  update: {},
  view: (h, model) => h.p.children(model.items),
}`),
      errors: [{ messageId: "browser" }],
    },
    {
      code: component(`{
  init: () => ({ items: [] }),
  update: { Opened: ($) => $.evolve({ items: [document.title] }) },
  view: (h, model) => h.p.children(model.items),
}`),
      errors: [{ messageId: "browser" }],
    },
    {
      code: component(`{
  init: () => ({ items: [] }),
  update: {},
  view: (h, model) =>
    h.p.children(model.items, Effect.runSync(Effect.succeed("x"))),
}`),
      errors: [{ messageId: "run" }],
    },
    {
      code: `export const Banner = (h, flags) =>
  h.p.children(flags.title, navigator.language);`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `export const Rows = (h, rows) =>
  rows.map((row) => h.li.key(row).children(localStorage.getItem(row)));`,
      errors: [{ messageId: "browser" }],
    },
  ],
  valid: [
    component(`{
  init: () => ({ items: [] }),
  update: {},
  view: (h, model) => h.p.children(model.items),
}`),
    `export const Copy = Command.make("Copy", { args: {} }, () =>
  Effect.sync(() => window.location.href));`,
    `export const Banner = (h, location) => h.p.children(location.title);`,
    `export const read = () => document.title;`,
  ],
});

tester.run("no-position-key", ruleOf("no-position-key"), {
  invalid: [
    {
      code: `export const List = (h, rows) =>
  rows.map((row, index) => h.li.key(index).children(row.name));`,
      errors: [{ messageId: "position" }],
    },
    {
      code: `export const List = (h, rows) =>
  rows.map((row, index) => h.li.key(\`\${row.name}-\${index}\`).children(row.name));`,
      errors: [{ messageId: "position" }],
    },
    {
      code: `export const List = (h, rows) =>
  rows.map((row, at) => h.li.key(String(at)).children(row.name));`,
      errors: [{ messageId: "position" }],
    },
  ],
  valid: [
    `export const List = (h, rows) =>
  rows.map((row) => h.li.key(row.id).children(row.name));`,
    `export const List = (h, rows) =>
  rows.map((row, index) => h.li.key(row.id).attr("data-at", String(index)));`,
  ],
});

tester.run("keyed-list-rows", ruleOf("keyed-list-rows"), {
  invalid: [
    {
      code: component(`{
  init: () => ({ items: [] }),
  update: {},
  view: (h, model) => h.ul.children(model.items.map((item) => h.li.children(item))),
}`),
      errors: [{ messageId: "missingKey" }],
    },
    {
      code: component(`{
  init: () => ({ items: [] }),
  update: {},
  view: (h, model) =>
    h.table.children(model.items.map((item) => h.tr.class("row").children(item))),
}`),
      errors: [{ messageId: "missingKey" }],
    },
  ],
  valid: [
    component(`{
  init: () => ({ items: [] }),
  update: {},
  view: (h, model) =>
    h.ul.children(model.items.map((item) => h.li.key(item).class("row").children(item))),
}`),
    `export const StaticList = (h, items) =>
  h.ul.children(items.map((item) => h.li.children(item)));`,
  ],
});

tester.run("no-raw-event-attribute", ruleOf("no-raw-event-attribute"), {
  invalid: [
    {
      code: `export const B = (h) => h.button.attr("onclick", "go()");`,
      errors: [{ messageId: "event" }],
    },
    {
      code: `export const B = (h) => h.img.attrs({ onerror: "hide(this)", alt: "" });`,
      errors: [{ messageId: "event" }],
    },
  ],
  valid: [
    `export const B = (h, msg) => h.button.on("click", msg);`,
    `export const B = (h) => h.a.attr("one", "1").attrs({ "data-on": "x" });`,
  ],
});

tester.run("no-raw-html-sink", ruleOf("no-raw-html-sink"), {
  invalid: [
    {
      code: `export const write = (node, html) => { node.innerHTML = html; };`,
      errors: [{ messageId: "sink" }],
    },
    {
      code: `export const write = (node, html) => node.insertAdjacentHTML("beforeend", html);`,
      errors: [{ messageId: "sink" }],
    },
    {
      code: `export const write = (html) => document.write(html);`,
      errors: [{ messageId: "sink" }],
    },
  ],
  valid: [
    `export const write = (node, text) => { node.textContent = text; };`,
    `export const read = (node) => node.innerHTML;`,
    `export const log = (stream, line) => stream.write(line);`,
  ],
});

tester.run("hydrate-decoded-props", ruleOf("hydrate-decoded-props"), {
  invalid: [
    {
      code: `export const layer = (container, state) =>
  HtmlHydrate.hydrate(Island, state.props, container, state);`,
      errors: [{ messageId: "props" }],
    },
    {
      code: `export const layer = (container, state, text) =>
  HtmlHydrate.hydrate(Island, JSON.parse(text), container, state);`,
      errors: [{ messageId: "props" }],
    },
  ],
  valid: [
    `export const layer = (container, state) =>
  HtmlHydrate.hydrate(Island, HtmlHydrate.decodeProps(Island, state), container, state);`,
    `export const layer = (container, state) =>
  HtmlHydrate.hydrate(App, Router.props(AppRoute), container, state);`,
  ],
});

tester.run("lazy-browser-reads", ruleOf("lazy-browser-reads"), {
  invalid: [
    {
      code: `export const Swap = (rendered) =>
  rendered.pipe(Effect.andThen(swap(window.location.pathname)));`,
      errors: [{ messageId: "eager" }],
    },
    {
      code: `export const title = Effect.succeed(document.title);`,
      errors: [{ messageId: "eager" }],
    },
  ],
  valid: [
    `export const Swap = (rendered) =>
  rendered.pipe(Effect.andThen(Effect.suspend(() => swap(window.location.pathname))));`,
    `export const title = Effect.sync(() => document.title);`,
    `export const Copy = (url) => Effect.tryPromise(() => navigator.clipboard.writeText(url));`,
  ],
});

tester.run("textarea-through-kit", ruleOf("textarea-through-kit"), {
  invalid: [
    {
      code: `export const field = (h, value) => h.textarea.value(value);`,
      errors: [{ messageId: "textarea" }],
    },
  ],
  valid: [
    `export const field = (h, value) => Textarea(h, value).attr("name", "description");`,
    `export const look = inplaceLook("textarea");`,
  ],
});
