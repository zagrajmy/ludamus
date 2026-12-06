import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";

const Greeting = Html.component({
  message: UiSchema.TaggedEnum({ Ignored: {} }),
  model: Schema.Struct({}),
  name: "Greeting",
  props: Schema.Struct({ name: Schema.String }),
}).make({
  init: () => ({}),
  update: { Ignored: ($) => $.model },
  view: (h) =>
    h.section.children(
      h.h1.children(`Hello, ${h.props.name}`),
      h.p.children("x")
    ),
});

const rendered = await Effect.runPromise(
  HtmlServer.renderToHtml(Greeting, { name: "world" })
);

process.stdout.write(`${rendered.html}\n`);
