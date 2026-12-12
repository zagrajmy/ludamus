import { type ReactNode, useState } from "react";

import type { Pill } from "../generated/Pill";
import type { Session } from "../generated/Session";

import { Card } from "../components/event/CardGrid";
import { FormCombobox } from "../components/FormCombobox";
import { listBulletOutline, mapOutline, squares2x2Outline } from "../components/icons";
import { Switcher } from "../components/Switcher";
import { useT } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `design_fixtures.py`: two select fields that overflow the card's tags cloud. */
const OVERFLOW_SYSTEMS = [
  "D&D 5e",
  "Pathfinder",
  "Fate",
  "Vampire: The Masquerade 5th Edition",
  "Call of Cthulhu",
  "Blades in the Dark",
];
const OVERFLOW_TRIGGERS = [
  "horror",
  "violence",
  "gore",
  "body horror",
  "spiders",
  "claustrophobia",
  "mind control",
  "character death",
  "romance",
  "alcohol",
  "gambling",
];
/** The event page's `VISIBLE_PILLS`: a field's values a card shows before the rest fold. */
const VISIBLE_PILLS = 4;

const pillsOf = (values: string[], icon: string) => ({
  shown: values.slice(0, VISIBLE_PILLS).map((value): Pill => ({ value, icon })),
  folded: values.slice(VISIBLE_PILLS).map((value): Pill => ({ value, icon })),
});

function overflowSession(): Session {
  const systems = pillsOf(OVERFLOW_SYSTEMS, "book-open");
  const triggers = pillsOf(OVERFLOW_TRIGGERS, "exclamation-triangle");
  return {
    data: {},
    id: 3,
    title: "Overflow Tags (Design Preview)",
    host: "Alex Designer",
    hostAvatar: null,
    description: "Two overflowing fields share one +N on the tags cloud.",
    coverUrl: null,
    minAge: 12,
    duration: "",
    spaceId: 0,
    tracks: [],
    category: "",
    tags: [
      ...OVERFLOW_SYSTEMS.map((value) => ({ slug: "system", value })),
      ...OVERFLOW_TRIGGERS.map((value) => ({ slug: "triggers", value })),
    ],
    pills: [...systems.shown, ...triggers.shown],
    overflow: [...systems.folded, ...triggers.folded],
    start: 0,
    end: 0,
    startLabel: "",
    endLabel: "",
    whenLabel: "",
    status: "available",
    availability: "available",
    takesEnrollment: true,
    enrolled: 2,
    waiting: 0,
    limit: 6,
    spotsLeft: 4,
    scarce: false,
    ended: false,
    bookmarks: 0,
    faces: [
      { name: "Sam Player", url: null },
      { name: "Jordan Gamer", url: null },
    ],
    tiles: [],
    room: "Table 1",
    path: "Main Hall > Table 1",
    crumbs: [
      { name: "Main Hall", filter: null },
      { name: "Table 1", filter: null },
    ],
    venueId: 0,
    venueName: "",
    roomOrder: [false, 0, ""],
  };
}

function Tile({ code, wide, children }: { code: string; wide?: boolean; children: ReactNode }) {
  return (
    <div
      className={`relative bg-background pt-12 px-8 pb-8 min-h-48 flex items-center justify-center ${
        wide ? "sm:col-span-2 lg:col-span-3" : ""
      }`}
    >
      <code className="absolute top-3 left-3 text-xs text-foreground-muted">{code}</code>
      {children}
    </div>
  );
}

/**
 * Django's `design.html`, the Tessera preview, as far as this slice has its components: the
 * buttons, the segmented switcher, the multiple-choice combobox in a form, and the session
 * card's tags cloud.
 */
export default function Design({ shell }: { shell: ShellProps }) {
  return (
    <Shell shell={shell}>
      <DesignBody />
    </Shell>
  );
}

function DesignBody() {
  const { t } = useT();
  const session = overflowSession();
  const [view, setView] = useState("b");
  return (
    <>
      <h1 className="text-2xl sm:text-3xl font-bold text-foreground mb-2">Tessera</h1>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-border border border-border">
        <Tile code=".btn" wide>
          <div className="flex flex-wrap items-start gap-3">
            <button type="button" className="btn btn-primary">
              Primary
            </button>
            <button type="button" className="btn btn-secondary">
              Secondary
            </button>
            <button type="button" className="btn btn-danger">
              Danger
            </button>
          </div>
        </Tile>
        <Tile code="tessera_combobox multiple=True">
          <form className="w-full max-w-xs" aria-label={t("Multiple fruit")}>
            <FormCombobox
              id="t-combobox-multiple"
              name="fruit"
              label={t("Multiple fruit")}
              labelClass="sr-only"
              choices={[
                { value: "apple", label: t("Apple"), selected: true },
                { value: "apricot", label: t("Apricot") },
                { value: "cherry", label: t("Cherry"), selected: true },
              ]}
            />
          </form>
        </Tile>
        <Tile code="switcher">
          <Switcher
            name="design-switcher"
            label="Example switcher"
            value={view}
            onChange={setView}
            segments={[
              { value: "a", icon: listBulletOutline, title: "List", label: "List view" },
              { value: "b", icon: squares2x2Outline, title: "Grid", label: "Grid view" },
              { value: "c", icon: mapOutline, title: "Map", label: "Map view" },
            ]}
          />
        </Tile>
        <Tile code="event/_session_card.html" wide>
          <div className="session-grid w-full grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
            <Card session={session} slug="" onOpen={() => undefined} />
          </div>
        </Tile>
      </div>
    </>
  );
}
