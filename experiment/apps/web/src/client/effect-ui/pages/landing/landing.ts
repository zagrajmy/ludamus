import type { Html } from "effect/ui/html";

import type { Translator } from "../../../../ui/i18n.js";
import type { LandingFlags } from "../../../landing/flags.js";
import { IslandSlot } from "../../shell/islands.js";
import { groupEnrollment } from "./group-enrollment.js";
import { orgFinal } from "./org-final.js";
import { orgHero } from "./org-hero.js";
import { orgObjections } from "./org-objections.js";
import { orgPitch } from "./org-pitch.js";
import { orgProblem } from "./org-problem.js";
import { orgProof } from "./org-proof.js";
import { orgTestimonials } from "./org-testimonials.js";
import { player } from "./player.js";
import { printSection } from "./print-section.js";
import { scena } from "./scena.js";

const AudienceRadio = <M>(
  h: Html.H<M>,
  options: Readonly<{ checked: boolean; id: string }>
) =>
  h.input
    .class("sr-only")
    .attrs({ id: options.id, name: "landing-aud", type: "radio" })
    .checked(options.checked);

export const LandingContent = <M>(
  h: Html.H<M>,
  flags: LandingFlags,
  translator: Translator
) => {
  const context = { translator };

  return h.div
    .class("landing group/aud leading-[1.55]")
    .children(
      AudienceRadio(h, { checked: true, id: "aud-org" }),
      AudienceRadio(h, { checked: false, id: "aud-gracz" }),
      orgHero(flags, context, h),
      orgProof(flags, context, h),
      orgProblem(flags, context, h),
      scena(context, h),
      orgPitch(flags, context, h),
      groupEnrollment(flags, context, h),
      printSection(flags, context, h),
      orgObjections(flags, context, h),
      orgTestimonials(flags, context, h),
      orgFinal(flags, context, h),
      player(flags, context, h),
      IslandSlot(h, "page")
    );
};
