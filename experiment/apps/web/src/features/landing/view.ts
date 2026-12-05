import { defineView } from "foldkit/submodel";

import { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import { cx } from "../../ui/cx.js";
import type { Translator } from "../../ui/i18n.js";
import { pageContextOf } from "../page-context.js";
import type { PageContext, PageInputs } from "../page-context.js";
import type { PageTitle } from "../shell/title.js";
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

export const landingTitle = (context: PageContext): PageTitle => ({
  name: context.translator.t("Zagrajmy • conventions and events"),
  sphereSuffix: false,
});

export const landingDescription = (translator: Translator) =>
  translator.t(
    "Zagrajmy runs your event programme: proposals, review, the schedule, the event page, enrollment with waiting lists, and print. Write to us: kontakt@zagrajmy.net"
  );

export const landingView = defineView<LandingModel, LandingMessage, PageInputs>(
  (model, inputs, h) => {
    const context = pageContextOf(inputs.shell);

    return h.div(
      [
        h.Class(
          cx(
            "landing group/aud leading-[1.55]",
            model.isChoreographyDone && "ld-done"
          )
        ),
      ],
      [
        h.input([
          h.Class("sr-only"),
          h.Type("radio"),
          h.Name("landing-aud"),
          h.Id("aud-org"),
          h.Checked(model.audience === "organizers"),
          h.OnChange(() =>
            LandingMessage.ChangedAudience({ audience: "organizers" })
          ),
        ]),
        h.input([
          h.Class("sr-only"),
          h.Type("radio"),
          h.Name("landing-aud"),
          h.Id("aud-gracz"),
          h.Checked(model.audience === "players"),
          h.OnChange(() =>
            LandingMessage.ChangedAudience({ audience: "players" })
          ),
        ]),
        ...orgHero(model, context, h),
        ...orgProof(model, context, h),
        ...orgProblem(model, context, h),
        ...scena(model, context, h),
        ...orgPitch(model, context, h),
        ...groupEnrollment(model, context, h),
        ...printSection(model, context, h),
        ...orgObjections(model, context, h),
        ...orgTestimonials(model, context, h),
        ...orgFinal(model, context, h),
        ...player(model, context, h),
      ]
    );
  }
);
