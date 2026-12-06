import type { Html } from "effect/ui/html";

import type { Audience } from "../../../landing/model.js";
import type { LandingContext } from "./context.js";

const labelClass =
  "cursor-pointer select-none text-[0.86rem] font-semibold text-foreground-secondary px-[0.85rem] py-[0.32rem] rounded-full transition-colors hover:text-foreground";

const checkedClass = (input: string) =>
  `group-has-[#${input}:checked]/aud:bg-bg-secondary group-has-[#${input}:checked]/aud:text-foreground group-has-[#${input}:checked]/aud:shadow-sm group-has-[#${input}:focus-visible]/aud:outline-2 group-has-[#${input}:focus-visible]/aud:outline-primary group-has-[#${input}:focus-visible]/aud:outline-offset-2`;

const inputs: Readonly<Record<Audience, string>> = {
  organizers: "aud-org",
  players: "aud-gracz",
};

const switchLabel = <M>(
  options: Readonly<{ audience: Audience; label: string }>,
  h: Html.H<M>
) =>
  h.label
    .attr("for", inputs[options.audience])
    .class(`${labelClass} ${checkedClass(inputs[options.audience])}`)
    .children(options.label);

export const audienceSwitch = <M>(context: LandingContext, h: Html.H<M>) =>
  h.div
    .class(
      "ld d0 inline-flex gap-[0.2rem] bg-bg-tertiary border border-border rounded-full p-[0.22rem]"
    )
    .attr("role", "group")
    .attr("aria-label", context.translator.t("Choose page view"))
    .children(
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
      )
    );
