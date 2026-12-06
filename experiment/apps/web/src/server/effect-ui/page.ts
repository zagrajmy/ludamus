import { UiSchema } from "effect/ui";

import { AboutFlags } from "../../client/about/flags.js";
import { ProposalAcceptFlags } from "../../client/accept/flags.js";
import { ContentPageFlags } from "../../client/content-page/flags.js";
import { EnrollPageFlags } from "../../client/enroll-page/flags.js";
import { EventPageFlags } from "../../client/event-page/flags.js";
import { EventsFeedFlags } from "../../client/events-feed/flags.js";
import { LandingFlags } from "../../client/landing/flags.js";
import { NotFoundFlags, NotPortedFlags } from "../../client/not-found/flags.js";
import { OfferPageFlags } from "../../client/offer-page/flags.js";
import { PanelChromeFlags } from "../../client/panel/chrome.js";
import { PanelPageFlags } from "../../client/panel/flags.js";
import { ProposeFlags } from "../../client/propose/flags.js";

export const EffectUiPage = UiSchema.TaggedEnum({
  About: { flags: AboutFlags },
  ContentPage: { flags: ContentPageFlags },
  EventPage: { flags: EventPageFlags },
  EnrollPage: { flags: EnrollPageFlags },
  EventsFeed: { flags: EventsFeedFlags },
  OfferPage: { flags: OfferPageFlags },
  Panel: { chrome: PanelChromeFlags, page: PanelPageFlags },
  Landing: { flags: LandingFlags },
  NotFound: { flags: NotFoundFlags },
  NotPorted: { flags: NotPortedFlags },
  ProposalAccept: { flags: ProposalAcceptFlags },
  Propose: { flags: ProposeFlags },
});

export type RenderedPage = typeof EffectUiPage.Type;
