import { type MouseEvent, type ReactNode, useState } from "react";

import type { DesignPreview } from "../generated/DesignPreview";
import type { Pill } from "../generated/Pill";
import type { Session } from "../generated/Session";

import { Avatar } from "../components/Avatar";
import { LogoLockup, LogoMark } from "../components/Brand";
import { Card } from "../components/event/CardGrid";
import { Proposal, type ProposalCard } from "../components/event/ReviewQueue";
import { FeedGrid } from "../components/FeedCard";
import { pushFlash } from "../components/FlashRegion";
import { Icon } from "../components/Icon";
import {
  adjustmentsHorizontalOutline,
  arrowDownTrayOutline,
  calendarDaysOutline,
  calendarMicro,
  calendarMini,
  calendarOutline,
  calendarSolid,
  checkCircleOutline,
  clipboardDocumentSolid,
  exclamationTriangleOutline,
  informationCircleOutline,
  listBulletOutline,
  mapOutline,
  minusCircleOutline,
  photoOutline,
  shieldExclamationOutline,
  speakerWaveOutline,
  squares2x2Outline,
  tableCellsOutline,
  userOutline,
  usersOutline,
  xCircleOutline,
} from "../components/icons";
import { useT } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { BottomSheet } from "../tessera/BottomSheet";
import { Button, DialogCloseButton, IconButton } from "../tessera/Button";
import { Checkbox, CheckboxField, CheckboxToggle } from "../tessera/Checkbox";
import { TesseraCombobox } from "../tessera/Combobox";
import { Copy } from "../tessera/Copy";
import { cx } from "../tessera/cx";
import { Field } from "../tessera/Field";
import { Dropzone } from "../tessera/FileInput";
import { Input } from "../tessera/Input";
import { Label } from "../tessera/Label";
import { LinkTile } from "../tessera/LinkTile";
import { ChoiceList, ChoiceOption, Swatch } from "../tessera/Radio";
import { Range } from "../tessera/Range";
import { Select } from "../tessera/Select";
import { ChoiceButtons, Switcher } from "../tessera/Switcher";
import { Table } from "../tessera/Table";
import { Tab, Tabs, TabShell } from "../tessera/Tabs";
import { Textarea } from "../tessera/Textarea";
import {
  VisibilityBadge,
  VisibilityHeader,
  VisibilityIcon,
  VisibilityLegend,
} from "../tessera/Visibility";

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

/** Django's `mock_session_data`: a scheduled session with two short select fields. */
function designSession(systems: string[], triggers: string[]): Session {
  const system = pillsOf(systems, "book-open");
  const trigger = pillsOf(triggers, "exclamation-triangle");
  return {
    data: {},
    id: 1,
    title: "Design System Session Card",
    host: "Alex Designer",
    hostAvatar: null,
    hostFlagged: false,
    guild: null,
    description: "A sample session for the design page. Host and tags are mock data.",
    coverUrl: null,
    minAge: 16,
    duration: "",
    spaceId: 0,
    tracks: [],
    category: "",
    tags: [
      ...systems.map((value) => ({ slug: "system", value })),
      ...triggers.map((value) => ({ slug: "triggers", value })),
    ],
    pills: [...system.shown, ...trigger.shown],
    overflow: [...system.folded, ...trigger.folded],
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

const SYSTEMS = OVERFLOW_SYSTEMS.slice(0, 3);
const TRIGGERS = OVERFLOW_TRIGGERS.slice(0, 2);

/** Django's `mock_session_data_ended`: a full session that already ended. */
function endedSession(): Session {
  const session = designSession(SYSTEMS, []);
  return {
    ...session,
    id: 2,
    title: "Ended Session (Design Preview)",
    description: "Ended session for design preview.",
    minAge: 0,
    status: "ended",
    availability: "ended",
    enrollmentOpen: false,
    enrolled: 6,
    spotsLeft: 0,
    ended: true,
    faces: [...session.faces, { name: "Casey Demo", url: null, flagged: false }],
  };
}

/** Django's `mock_session_data_overflow`: two overflowing fields share one +N. */
function overflowSession(): Session {
  return {
    ...designSession(OVERFLOW_SYSTEMS, OVERFLOW_TRIGGERS),
    id: 3,
    title: "Overflow Tags (Design Preview)",
    description: "Two overflowing fields share one +N on the tags cloud.",
    minAge: 12,
  };
}

/** Django's `mock_session_proposal`: the first card unscheduled, with the times it offers. */
function proposalCard(preview: DesignPreview): ProposalCard {
  const session = designSession(SYSTEMS, TRIGGERS);
  return {
    id: session.id,
    title: session.title,
    host: session.host,
    hostAvatar: null,
    description: session.description,
    coverUrl: null,
    duration: "",
    limit: session.limit,
    pills: session.pills,
    overflow: session.overflow,
    minAge: session.minAge,
    url: "#",
    firstOffer: preview.firstOffer,
    moreOffers: preview.moreOffers,
  };
}

function Tile({
  code,
  span,
  className = "flex items-center justify-center",
  children,
}: {
  /** The tile's caption: the template or tag it shows; several sit in a row. */
  code: string | string[];
  span?: string;
  className?: string;
  children: ReactNode;
}) {
  const codes = typeof code === "string" ? [code] : code;
  return (
    <div className={cx("relative bg-background pt-12 px-8 pb-8 min-h-48", className, span)}>
      {codes.length === 1 ? (
        <code className="absolute top-3 left-3 text-xs text-foreground-muted">{codes[0]}</code>
      ) : (
        <div className="absolute top-3 left-3 flex flex-wrap gap-x-2">
          {codes.map((caption) => (
            <code key={caption} className="text-xs text-foreground-muted">
              {caption}
            </code>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}

const WIDE = "sm:col-span-2 lg:col-span-3";
const VARIANTS = ["primary", "secondary", "danger"] as const;
const LABELS = { primary: "Primary", secondary: "Secondary", danger: "Danger" } as const;

/** Django's `design.html`, the Tessera preview: each component drawn by Tessera, in Django's order. */
export default function Design({ shell, preview }: { shell: ShellProps; preview: DesignPreview }) {
  return (
    <Shell shell={shell} header={<h1 className={HEADER_TITLE}>Tessera</h1>}>
      <DesignBody preview={preview} />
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
      className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-4"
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
        <Button
          type="button"
          variant="secondary"
          size="btn"
          className="text-sm"
          onClick={() => pushFlash("success", t("Saved successfully."))}
        >
          {t("Show success")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="btn"
          className="text-sm"
          onClick={() => pushFlash("error", t("Something went wrong."))}
        >
          {t("Show sticky error")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="btn"
          className="text-sm"
          onClick={dismissAll}
        >
          {t("Dismiss all")}
        </Button>
      </div>
    </div>
  );
}

const SHEET_ID = "design-bottom-sheet";
const COVER = "/static/placeholder-images/01.webp";
const ALERTS = [
  { tone: "alert-success", role: "alert", icon: checkCircleOutline, text: "Saved successfully." },
  {
    tone: "alert-warning",
    role: "status",
    icon: exclamationTriangleOutline,
    text: "Heads up — this action is permanent.",
  },
  { tone: "alert-error", role: "alert", icon: xCircleOutline, text: "Something went wrong." },
  {
    tone: "alert-info",
    role: "status",
    icon: informationCircleOutline,
    text: "For your information.",
  },
  { tone: "alert-default", role: "status", icon: minusCircleOutline, text: "Neutral notice." },
] as const;
const GUILDS = ["Topory", "Tol Calen"];
const SHELL_TABS = [
  { key: "profile", icon: userOutline, label: "Personal" },
  { key: "parties", icon: usersOutline, label: "Parties" },
  { key: "avatar", icon: photoOutline, label: "Avatar" },
  { key: "safety", icon: shieldExclamationOutline, label: "Safety" },
];
const stay = (event: MouseEvent) => event.preventDefault();

/** Django's `tessera_form` of `design_fixtures.mock_form`. */
function DesignForm() {
  return (
    <>
      <Field name="name" label="Name" required>
        <Input maxLength={64} />
      </Field>
      <Field name="email" label="Email">
        <Input type="email" />
      </Field>
      <Field name="bio" label="Bio">
        <Textarea rows={3} />
      </Field>
      <Field name="color" label="Color">
        <Select
          options={[
            { value: "", label: "Pick one…" },
            { value: "r", label: "Red" },
            { value: "g", label: "Green" },
            { value: "b", label: "Blue" },
          ]}
        />
      </Field>
      <CheckboxField name="subscribe" label="Subscribe to updates" />
    </>
  );
}

function DesignBody({ preview }: { preview: DesignPreview }) {
  const { t } = useT();
  const [view, setView] = useState("b");
  const [coral, setCoral] = useState(true);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-border border border-border">
      <Tile code={[".btn", "tessera_button"]} span={WIDE}>
        <div className="grid w-full max-w-5xl grid-cols-2 gap-6 lg:grid-cols-4">
          <div className="flex flex-col items-start gap-3">
            <code className="text-xs text-foreground-muted">.btn</code>
            {VARIANTS.map((variant) => (
              <Button key={variant} type="button" variant={variant} size="btn">
                {LABELS[variant]}
              </Button>
            ))}
          </div>
          {(["sm", "md", "lg"] as const).map((size) => (
            <div key={size} className="flex flex-col items-start gap-3">
              <code className="text-xs text-foreground-muted">{size}</code>
              {VARIANTS.map((variant) => (
                <Button key={variant} variant={variant} size={size}>
                  {LABELS[variant]}
                </Button>
              ))}
              {size === "md" && (
                <Button type="button" variant="link" size="md">
                  Link
                </Button>
              )}
            </div>
          ))}
        </div>
      </Tile>
      <Tile code=".icon-btn">
        <div className="flex flex-wrap items-center justify-center gap-0.5">
          <IconButton
            look="plain"
            icon={adjustmentsHorizontalOutline}
            iconClassName="w-3.5 h-3.5"
            label="Neutral"
          />
        </div>
      </Tile>
      <Tile code="{% tessera_dialog_close_button %}">
        <div className="flex w-64 items-center justify-between gap-3 rounded-xl border border-border bg-bg-secondary px-5 py-4">
          <span id="design-dialog-title" className="font-semibold text-foreground">
            Dialog title
          </span>
          <DialogCloseButton dialogId="design-dialog" />
        </div>
      </Tile>
      <Tile code="{% tessera_link_tile %}">
        <div className="w-64">
          <LinkTile
            idPrefix="design-link"
            href="#"
            title={t("Event")}
            description={t(
              "For a convention or a bigger meetup. Collect program proposals and build a timetable.",
            )}
            icon={calendarDaysOutline}
          />
        </div>
      </Tile>
      <Tile code="{% switcher %}">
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
      <Tile code="{% tessera_choice_buttons %}">
        <form method="get">
          <ChoiceButtons
            name="design-choice"
            selected="b"
            choices={[
              { value: "a", label: "Weekly" },
              { value: "b", label: "Monthly" },
            ]}
          />
        </form>
      </Tile>
      <Tile code="{% tessera_copy %}">
        <div className="flex w-56 flex-col items-center gap-4">
          <Copy variant="chip" text="@ada" />
          <Copy text="https://ludamus.example/e/abc123/">
            <Icon icon={clipboardDocumentSolid} className="h-4 w-4 flex-shrink-0" />
            Copy link
          </Copy>
        </div>
      </Tile>
      <Tile code="{% icon %}">
        <div className="flex flex-wrap items-center justify-center gap-3 text-foreground">
          <Icon icon={calendarOutline} className="w-4 h-4" />
          <Icon icon={calendarOutline} className="w-5 h-5" />
          <Icon icon={calendarOutline} className="w-6 h-6" />
          <Icon icon={calendarSolid} className="w-5 h-5" />
          <Icon icon={calendarMini} className="w-5 h-5" />
          <Icon icon={calendarMicro} className="w-4 h-4" />
        </div>
      </Tile>
      <Tile code="avatar.html">
        <div className="flex items-end justify-center gap-3">
          {["size-6", "size-8", "size-12", "size-16"].map((size) => (
            <Avatar key={size} name="Alex Designer" url={null} size={size} />
          ))}
        </div>
      </Tile>
      <Tile code=".card">
        <div className="card w-full max-w-xs">
          <div className="card-header">
            <h3 className="font-semibold text-foreground">Card title</h3>
          </div>
          <div className="card-body">
            <p className="text-sm text-foreground-secondary">
              Contained section, used in panel pages.
            </p>
          </div>
        </div>
      </Tile>
      <Tile code="{% tessera_table %} · data-row-action" span={WIDE}>
        <div className="w-full max-w-2xl">
          <p className="mb-4 text-sm text-foreground-muted">
            {t(
              "A hoverable row's background follows the default action — Edit or Details. Mark that link with data-row-action. Delete and other controls stay their own targets.",
            )}
          </p>
          <Table>
            <caption className="sr-only">{t("Example guilds")}</caption>
            <thead className="bg-bg-tertiary">
              <tr>
                <th
                  scope="col"
                  className="px-6 py-3 text-left text-xs font-semibold text-foreground tracking-wider"
                >
                  {t("Guild")}
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-right text-xs font-semibold text-foreground tracking-wider"
                >
                  {t("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {GUILDS.map((guild) => (
                <tr key={guild} className="hover:bg-bg-tertiary">
                  <td className="px-6 py-4 text-sm font-medium text-foreground">{guild}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <a
                      href="#edit"
                      data-row-action=""
                      className="text-primary hover:text-primary/80 mr-4"
                    >
                      {t("Edit")}
                    </a>
                    <a href="#delete" className="text-danger hover:text-danger/80">
                      {t("Delete")}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </Tile>
      <Tile code=".alert" span={WIDE}>
        <div className="w-full max-w-2xl flex flex-col gap-4">
          <ToastPlayground />
          {ALERTS.map((alert) => (
            <div
              key={alert.tone}
              className={`alert backdrop-blur-lg ${alert.tone} flex items-center`}
              role={alert.role}
            >
              <Icon icon={alert.icon} className="w-5 h-5 mr-3" />
              <span>{alert.text}</span>
            </div>
          ))}
        </div>
      </Tile>
      <Tile code="text-field.html">
        <div className="w-full max-w-xs">
          <Input id="t-text" name="t-text" placeholder="Placeholder" />
        </div>
      </Tile>
      <Tile code="textarea.html">
        <div className="w-full max-w-xs">
          <Textarea id="t-textarea" name="t-textarea" rows={3} placeholder="Placeholder" />
        </div>
      </Tile>
      <Tile code="{% select %}">
        <div className="w-full max-w-xs">
          <Select
            id="t-select"
            name="t-select"
            options={[
              { value: "", label: "Choose an option…" },
              { value: "a", label: "Option A" },
              { value: "b", label: "Option B" },
            ]}
          />
        </div>
      </Tile>
      <Tile code="{% tessera_combobox %}">
        <div className="w-full max-w-xs">
          <Label visuallyHidden htmlFor="t-combobox">
            Fruit
          </Label>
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
          <Label visuallyHidden htmlFor="t-combobox-placeholder">
            Fruit, unset
          </Label>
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
          <Label visuallyHidden htmlFor="t-combobox-multiple">
            {t("Multiple fruit")}
          </Label>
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
          <Label visuallyHidden htmlFor="t-combobox-disabled-options">
            {t("Fruit with disabled options")}
          </Label>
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
      <Tile code="tessera_combobox multiple=True chips=True">
        <form className="w-full max-w-xs" aria-label={t("Fruit as chips")}>
          <Label
            bare
            htmlFor="t-combobox-chips"
            className="block mb-1.5 text-sm font-medium text-foreground-primary"
          >
            {t("Fruit as chips")}
          </Label>
          <TesseraCombobox
            id="t-combobox-chips"
            name="fruit"
            multiple
            chips
            options={[
              { value: "apple", label: t("Apple"), selected: true },
              { value: "apricot", label: t("Apricot") },
              { value: "banana", label: t("Banana") },
              { value: "cherry", label: t("Cherry"), selected: true },
              { value: "plum", label: t("Plum"), disabled: true },
            ]}
          />
        </form>
      </Tile>
      <Tile code="checkbox-field.html">
        <Checkbox id="t-checkbox" name="t-checkbox" label="Checkbox" defaultChecked />
      </Tile>
      <Tile code="{% tessera_range %}">
        <Range
          id="t-range"
          name="t-range"
          min={0}
          max={10}
          step={1}
          defaultValue={3}
          aria-label="Example slider"
          className="w-56"
        />
      </Tile>
      <div className="relative bg-background pt-12 px-8 pb-8 min-h-48 flex items-center justify-center">
        <code id="t-swatch-caption" className="absolute top-3 left-3 text-xs text-foreground-muted">
          {"{% tessera_swatch %}"}
        </code>
        <div
          role="radiogroup"
          aria-labelledby="t-swatch-caption"
          className="flex items-center gap-2"
        >
          <Swatch value="auto" name="t-swatch" label="Auto" shape="word" defaultChecked />
          <Swatch value="ink" name="t-swatch" label="Dark" color="#1c1917" />
          <Swatch value="light" name="t-swatch" label="Light" color="#fafaf9" />
          <Swatch value="coral" name="t-swatch" label="Coral" color="#f85a3c" />
        </div>
      </div>
      <Tile
        code="tessera_checkbox_toggle"
        className="flex flex-wrap items-center justify-center gap-2"
      >
        <CheckboxToggle id="t-toggle-off" name="t-toggle-off" label="Only with enrollment" />
        <CheckboxToggle id="t-toggle-on" name="t-toggle-on" label="Hide ended" defaultChecked />
      </Tile>
      <Tile code="choice-group.html">
        <ChoiceList>
          <ChoiceOption type="radio" id="design-radio-a" name="t-radio" value="a" defaultChecked>
            Radio A
          </ChoiceOption>
          <ChoiceOption type="radio" id="design-radio-b" name="t-radio" value="b">
            Radio B
          </ChoiceOption>
        </ChoiceList>
      </Tile>
      <Tile code="file-dropzone.html" span="sm:col-span-2">
        <div className="w-full max-w-md">
          <Dropzone id="t-file" name="t-file" label="Upload file" accept="image/*" />
        </div>
      </Tile>
      <Tile code="file-dropzone.html — crop guides" span={WIDE} className="">
        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs text-foreground-muted">
              crop=&quot;edges&quot; — cropped on both axes
            </p>
            <Dropzone
              id="t-file-edges"
              name="t-file-edges"
              label="Cover image"
              accept="image/*"
              initialUrl={COVER}
              initialName="cover.webp"
              crop="edges"
            />
          </div>
          <div>
            <p className="mb-2 text-xs text-foreground-muted">
              crop=&quot;top-and-bottom&quot; — width preserved
            </p>
            <Dropzone
              id="t-file-strip"
              name="t-file-strip"
              label="Cover image"
              accept="image/*"
              initialUrl={COVER}
              initialName="cover.webp"
              crop="top-and-bottom"
            />
          </div>
        </div>
      </Tile>
      <Tile code="{% tessera_form %}" span={WIDE}>
        <div className="w-full max-w-xl">
          <DesignForm />
        </div>
      </Tile>
      <Tile code="{% tabs %}">
        <Tabs>
          <Tab tabKey="a" icon={userOutline} href="#" active onClick={stay}>
            One
          </Tab>
          <Tab tabKey="b" icon={usersOutline} href="#" active={false} onClick={stay}>
            Two
          </Tab>
        </Tabs>
      </Tile>
      <Tile code='{% tabs variant="segment" %}'>
        <Tabs variant="segment">
          <Tab tabKey="a" icon={listBulletOutline} href="#" active onClick={stay}>
            List
          </Tab>
          <Tab tabKey="b" icon={tableCellsOutline} href="#" active={false} onClick={stay}>
            Rooms
          </Tab>
        </Tabs>
      </Tile>
      <Tile code="visibility-*">
        <div className="w-full flex flex-col gap-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="text-foreground-muted text-xs">badge:</span>
            <VisibilityBadge isPublic />
            <VisibilityBadge isPublic={false} />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-foreground-muted text-xs">icon:</span>
            <VisibilityIcon isPublic />
            <VisibilityIcon isPublic={false} />
          </div>
          <VisibilityHeader isPublic first />
          <VisibilityHeader isPublic={false} />
          <VisibilityLegend />
        </div>
      </Tile>
      <Tile code="event_card.html" span={WIDE}>
        <FeedGrid items={[preview.event]} showHidden={false} className="w-full" />
      </Tile>
      <Tile code="event/_session_card.html" span={WIDE}>
        <div className="session-grid w-full grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          {[designSession(SYSTEMS, TRIGGERS), endedSession(), overflowSession()].map((session) => (
            <Card key={session.id} session={session} slug="" onOpen={() => undefined} />
          ))}
          <Proposal card={proposalCard(preview)} own={false} />
        </div>
      </Tile>
      <Tile code="sound.ts" span={WIDE} className="flex flex-col items-center justify-center gap-4">
        <p className="max-w-prose text-center text-sm text-foreground-muted">
          Interaction sounds (Cuelume), synthesised live with the Web Audio API — no audio files.
          Press a chip to audition; ambient playback across the app is on by default and can be
          switched off via the <Icon icon={speakerWaveOutline} className="inline w-4 h-4" /> toggle
          in the footer.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {SOUNDS.map((sound) => (
            <Button
              key={sound}
              type="button"
              variant="secondary"
              size="btn"
              fullWidthMobile={false}
              data-sound-play={sound.toLowerCase()}
              className="px-3 py-1.5 text-xs"
            >
              {sound}
            </Button>
          ))}
        </div>
      </Tile>
      <Tile
        code={["brand/logo-mark.html", "data-brand-hover"]}
        className="flex items-center justify-center [--brand-knockout:var(--color-background)]"
      >
        <div
          className="flex flex-col items-center gap-2 text-foreground"
          data-brand-hover="tuck-in"
        >
          <LogoMark className="size-24" />
          <code className="text-xs text-foreground-muted">
            data-brand-hover=&quot;tuck-in&quot; · navbar
          </code>
        </div>
      </Tile>
      <Tile
        code={["Logo Builder", "brand/logo-lockup.html"]}
        span="lg:col-span-2"
        className="flex flex-col items-center justify-center gap-6 [--brand-knockout:var(--color-background)]"
      >
        <div className="w-full max-w-md text-foreground" data-brand-hover="tuck-in">
          <LogoLockup className="w-full" mono={!coral} />
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <Checkbox
            id="lb-coral"
            name="lb-coral"
            label={t("Coral table")}
            checked={coral}
            onChange={(event) => setCoral(event.target.checked)}
          />
          <Button
            href="/static/brand/zagrajmy-logo-pack.zip"
            variant="secondary"
            size="sm"
            icon={arrowDownTrayOutline}
          >
            {t("Download")}
          </Button>
        </div>
      </Tile>
      <Tile
        code={["og-image.jpg", "scripts/og-image/card/", "mise run og-image"]}
        span={WIDE}
        className="flex flex-col items-center justify-center"
      >
        {/* NOTE: the card source is a build input never served, so this shows the task's
            output: the same file every unfurl fetches. */}
        <a href="/static/og-image.jpg" title={t("Open at full size")} className="w-full max-w-2xl">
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
      <Tile code={["tab-shell.html", "tab-shell-bar.html", "tab-shell-body.html"]} span={WIDE}>
        <div className="w-full max-w-xl">
          <TabShell
            tabs={
              <Tabs>
                {SHELL_TABS.map((tab, index) => (
                  <Tab
                    key={tab.key}
                    tabKey={tab.key}
                    icon={tab.icon}
                    href="#"
                    active={index === 0}
                    onClick={stay}
                  >
                    {tab.label}
                  </Tab>
                ))}
              </Tabs>
            }
          >
            <p className="text-sm text-foreground-muted">
              Tab shell body — unified profile and panel layout.
            </p>
          </TabShell>
        </div>
      </Tile>
      <Tile code={["bottom-sheet-head.html", "bottom-sheet.html"]} span="sm:col-span-2">
        <div className="w-full max-w-md flex flex-col gap-3">
          <Button href={`#${SHEET_ID}`} variant="secondary" size="btn" className="lg:hidden">
            Open sheet
          </Button>
          <BottomSheet
            id={SHEET_ID}
            title={t("Section")}
            closeUrl="/design/"
            height="half"
            open={false}
          >
            <p className="text-sm text-foreground-secondary">
              A card in the page from lg up, a bottom sheet below it.
            </p>
          </BottomSheet>
        </div>
      </Tile>
    </div>
  );
}
