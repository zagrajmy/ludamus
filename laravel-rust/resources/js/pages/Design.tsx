import { type ReactNode, useState } from "react";

import type { Pill } from "../generated/Pill";
import type { Session } from "../generated/Session";

import { LogoMark } from "../components/Brand";
import { Card } from "../components/event/CardGrid";
import { pushFlash } from "../components/FlashRegion";
import { listBulletOutline, mapOutline, squares2x2Outline } from "../components/icons";
import { useT } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { TesseraCombobox } from "../tessera/Combobox";
import { Switcher } from "../tessera/Switcher";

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
/** Django's `sound.ts` tile: one chip per sound to audition. */
const SOUNDS = [
  "Chime",
  "Sparkle",
  "Droplet",
  "Bloom",
  "Whisper",
  "Tick",
  "Press",
  "Release",
  "Toggle",
  "Success",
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
    hostFlagged: false,
    guild: null,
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
    enrollmentOpen: true,
    enrolled: 2,
    waiting: 0,
    limit: 6,
    spotsLeft: 4,
    scarce: false,
    ended: false,
    bookmarks: 0,
    faces: [
      { name: "Sam Player", url: null, flagged: false },
      { name: "Jordan Gamer", url: null, flagged: false },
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
 * buttons, the segmented switcher, the single and multiple-choice comboboxes (driven by Django's
 * own `combobox.ts`), and the session card's tags cloud.
 */
export default function Design({ shell }: { shell: ShellProps }) {
  return (
    <Shell shell={shell} header={<h1 className={HEADER_TITLE}>Tessera</h1>}>
      <DesignBody />
    </Shell>
  );
}

/** Django's toast playground (design-page.ts): raises toasts to watch them stack and leave. */
function ToastPlayground() {
  const { t } = useT();
  const dismissAll = () => {
    for (const button of document.querySelectorAll<HTMLButtonElement>(
      ".flash-region [data-flash] [data-flash-dismiss]",
    )) {
      button.click();
    }
  };
  return (
    <div
      role="group"
      aria-labelledby="toast-playground-title"
      className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-4 w-full max-w-2xl"
    >
      <div>
        <h3 id="toast-playground-title" className="font-semibold text-foreground">
          {t("Toast playground")}
        </h3>
        <p className="mt-1 text-sm text-foreground-muted">
          {t("Trigger fixed alerts here to test stacking, entry, and dismissal.")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-secondary text-sm"
          onClick={() => pushFlash("success", t("Saved successfully."))}
        >
          {t("Show success")}
        </button>
        <button
          type="button"
          className="btn btn-secondary text-sm"
          onClick={() => pushFlash("error", t("Something went wrong."))}
        >
          {t("Show sticky error")}
        </button>
        <button type="button" className="btn btn-secondary text-sm" onClick={dismissAll}>
          {t("Dismiss all")}
        </button>
      </div>
    </div>
  );
}

function DesignBody() {
  const { t } = useT();
  const session = overflowSession();
  const [view, setView] = useState("b");
  return (
    <>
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
        <Tile code="{% tessera_combobox %}">
          <div className="w-full max-w-xs">
            <label htmlFor="t-combobox" className="sr-only">
              Fruit
            </label>
            <TesseraCombobox
              id="t-combobox"
              name="t-combobox"
              options={[
                { value: "", label: "Any fruit" },
                { value: "apple", label: "Apple" },
                { value: "apricot", label: "Apricot" },
                { value: "blackcurrant", label: "Blackcurrant" },
                { value: "cherry", label: "Cherry" },
              ]}
            />
          </div>
        </Tile>
        <Tile code="{% tessera_combobox %} — disabled placeholder">
          <div className="w-full max-w-xs">
            <label htmlFor="t-combobox-placeholder" className="sr-only">
              Fruit, unset
            </label>
            <TesseraCombobox
              id="t-combobox-placeholder"
              name="t-combobox-placeholder"
              options={[
                { value: "", label: "Choose a fruit…", disabled: true, selected: true },
                { value: "apple", label: "Apple" },
                { value: "cherry", label: "Cherry" },
              ]}
            />
          </div>
        </Tile>
        <Tile code="tessera_combobox multiple=True">
          <form className="w-full max-w-xs" aria-label={t("Multiple fruit")}>
            <label htmlFor="t-combobox-multiple" className="sr-only">
              {t("Multiple fruit")}
            </label>
            <TesseraCombobox
              id="t-combobox-multiple"
              name="fruit"
              multiple
              options={[
                { value: "apple", label: t("Apple"), selected: true },
                { value: "apricot", label: t("Apricot") },
                { value: "cherry", label: t("Cherry"), selected: true },
              ]}
            />
          </form>
        </Tile>
        <Tile code="tessera_combobox multiple=True, disabled option">
          <form className="w-full max-w-xs" aria-label={t("Fruit with disabled options")}>
            <label htmlFor="t-combobox-disabled-options" className="sr-only">
              {t("Fruit with disabled options")}
            </label>
            <TesseraCombobox
              id="t-combobox-disabled-options"
              name="fruit"
              multiple
              options={[
                { value: "apple", label: t("Apple"), selected: true, disabled: true },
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
        <Tile code="sound.ts" wide>
          <div className="flex flex-col items-center gap-4">
            <p className="max-w-prose text-center text-sm text-foreground-muted">
              Interaction sounds (Cuelume), synthesised live with the Web Audio API — no audio
              files. Press a chip to audition; ambient playback across the app is on by default and
              can be switched off via the toggle in the footer.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {SOUNDS.map((sound) => (
                <button
                  key={sound}
                  type="button"
                  data-sound-play={sound.toLowerCase()}
                  className="btn btn-secondary px-3 py-1.5 text-xs"
                >
                  {sound}
                </button>
              ))}
            </div>
          </div>
        </Tile>
        <Tile code="brand/logo-mark.html">
          <div className="flex flex-col items-center gap-2 text-foreground [--brand-knockout:var(--color-background)]">
            <LogoMark className="size-24" />
          </div>
        </Tile>
        <Tile code="og-image.jpg" wide>
          {/* NOTE: the card source is a build input never served, so this shows the task's
              output: the same file every unfurl fetches. */}
          <a
            href="/static/og-image.jpg"
            title={t("Open at full size")}
            className="w-full max-w-2xl"
          >
            <img
              src="/static/og-image.jpg"
              alt={t(
                "Link preview card: the zagrajmy wordmark over a painted cylindrical space colony",
              )}
              width={1200}
              height={630}
              loading="lazy"
              className="w-full rounded-lg border border-border transition-colors hover:border-primary"
            />
          </a>
        </Tile>
        <Tile code=".alert" wide>
          <ToastPlayground />
        </Tile>
      </div>
    </>
  );
}
