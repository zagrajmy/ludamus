import { Option } from "effect";

import type { PanelChromeFlags } from "../src/client/panel/chrome.js";
import type {
  FacilitatorRow,
  FacilitatorsFlags,
} from "../src/client/panel/facilitators/flags.js";

export const panelChrome = (
  overrides: Partial<PanelChromeFlags> = {}
): PanelChromeFlags => ({
  activeNav: "facilitators",
  currentEvent: Option.some({
    dateLabel: "01 Nov 2031",
    isProposalActive: true,
    name: "Autumn Open Playtest",
    slug: "autumn-open",
  }),
  events: [
    { name: "Autumn Open Playtest", slug: "autumn-open" },
    { name: "Winter Gathering", slug: "winter-gathering" },
  ],
  locale: "en",
  ...overrides,
});

export const facilitatorRow = (
  overrides: Partial<FacilitatorRow> = {}
): FacilitatorRow => ({
  accreditationType: "standard",
  displayName: "Wanda Frost",
  isLinked: false,
  organizerName: "",
  sessionCount: 2,
  slug: "wanda-frost",
  ...overrides,
});

export const facilitatorsFlags = (
  overrides: Partial<FacilitatorsFlags> = {}
): FacilitatorsFlags => ({
  columns: [
    "name",
    "linked",
    "guild",
    "sessions",
    "accreditation",
    "organizer",
  ],
  eventSlug: "autumn-open",
  filters: { accreditation: "", organizer: "", search: "", sort: "" },
  listPath: "/panel/event/autumn-open/facilitators/",
  rows: [
    facilitatorRow(),
    facilitatorRow({
      accreditationType: "guest",
      displayName: "Ada McCall",
      slug: "ada-mccall",
    }),
  ],
  ...overrides,
});
