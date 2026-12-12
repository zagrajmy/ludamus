import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CopyShareLinkButton } from "../client/effect-ui/kit/feed-card.js";
import { writeClipboard } from "../client/shell/browser.js";
import { Locale, translator } from "../ui/i18n.js";
import { hydrator } from "./island.js";

const Message = UiSchema.TaggedEnum({
  Clicked: {},
  Copied: {},
  Reset: {},
});

const Copy = Command.make(
  "CopyShareLink",
  { args: { path: Schema.String } },
  ({ path }) =>
    Effect.suspend(() =>
      writeClipboard(`${window.location.origin}${path}`)
    ).pipe(
      Effect.match({
        onFailure: () => Message.Reset(),
        onSuccess: () => Message.Copied(),
      })
    )
);

const ResetLater = Command.make("ResetCopied", { args: {} }, () =>
  Effect.sleep("2 seconds").pipe(Effect.as(Message.Reset()))
);

export const CopyLink = Html.component({
  message: Message,
  model: Schema.Struct({ copied: Schema.Boolean }),
  name: "CopyLink",
  props: Schema.Struct({ locale: Locale, path: Schema.String }),
}).make({
  init: () => ({ copied: false }),
  update: {
    Clicked: ($) => $.run(Copy.make({ path: $.props.path })),
    Copied: ($) => $.evolve({ copied: true }).run(ResetLater.make({})),
    Reset: ($) => $.evolve({ copied: false }),
  },
  view: (h, model) =>
    CopyShareLinkButton(h, {
      copied: model.copied,
      onCopy: Message.Clicked(),
      sharePath: h.props.path,
      translator: translator(h.props.locale),
    }),
});

export const islands = { CopyLink: hydrator(CopyLink) };
