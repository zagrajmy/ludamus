import type { HtmlBuilder } from "foldkit/html";

import type { LandingMessage } from "../../client/landing/message.js";
import type { Audience } from "../../client/landing/model.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

const labelClass =
  "cursor-pointer select-none text-[0.86rem] font-semibold text-foreground-secondary px-[0.85rem] py-[0.32rem] rounded-full transition-colors hover:text-foreground";

const checkedClass = (input: string) =>
  `group-has-[#${input}:checked]/aud:bg-bg-secondary group-has-[#${input}:checked]/aud:text-foreground group-has-[#${input}:checked]/aud:shadow-sm group-has-[#${input}:focus-visible]/aud:outline-2 group-has-[#${input}:focus-visible]/aud:outline-primary group-has-[#${input}:focus-visible]/aud:outline-offset-2`;

const inputs: Readonly<Record<Audience, string>> = {
  organizers: "aud-org",
  players: "aud-gracz",
};

const switchLabel = (
  options: Readonly<{ audience: Audience; label: string }>,
  h: H
) =>
  h.label(
    [
      h.For(inputs[options.audience]),
      h.Class(`${labelClass} ${checkedClass(inputs[options.audience])}`),
    ],
    [options.label]
  );

export const audienceSwitch = (context: PageContext, h: H) =>
  h.div(
    [
      h.Class(
        "ld d0 inline-flex gap-[0.2rem] bg-bg-tertiary border border-border rounded-full p-[0.22rem]"
      ),
      h.Role("group"),
      h.AriaLabel(context.translator.t("Choose page view")),
    ],
    [
      switchLabel(
        {
          audience: "organizers",
          label: context.translator.t("For organizers"),
        },
        h
      ),
      switchLabel(
        { audience: "players", label: context.translator.t("For players") },
        h
      ),
    ]
  );
