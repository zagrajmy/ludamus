import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { DeletionBallot } from "../../generated/DeletionBallot";
import type { EventSettings as Settings } from "../../generated/EventSettings";
import type { Publication } from "../../generated/Publication";
import type { ShellProps } from "../../layouts/Shell";

import { CoverDesignerLink } from "../../components/CoverDesignerLink";
import { Icon } from "../../components/Icon";
import { checkOutline, trashMini } from "../../components/icons";
import { MarkdownTextarea } from "../../components/MarkdownTextarea";
import { RequiredMark, required } from "../../components/RequiredMark";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";
import { Dropzone, type Picked } from "../../tessera/FileInput";

type Props = {
  shell: ShellProps;
  chrome: Chrome;
  settings: Settings;
  startTime: string;
  endTime: string;
  publication: Publication;
  publicationTime: string;
  publicationChoices: Choice[];
  coverUrl: string | null;
  logoUrl: string | null;
  editChoices: Choice[];
  spaceChoices: Choice[];
  chatDefault: boolean;
  coverAccept: string;
  logoAccept: string;
  deletion: DeletionBallot;
};

type Errors = Record<string, string | undefined>;

const INPUT =
  "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";
const UNPICKED: Picked = { file: null, clear: false };

const choiceOf = (value: boolean | null): string => (value === null ? "" : String(value));

function Help({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={`${id}_help`} className="text-xs text-foreground-muted mt-1">
      {children}
    </p>
  );
}

function FieldError({ id, error }: { id: string; error: string | undefined }) {
  if (error === undefined) return null;
  return (
    <p id={`${id}_error`} className="text-xs mt-1 text-danger">
      {error}
    </p>
  );
}

function described(id: string, help: boolean, error: string | undefined): string | undefined {
  const ids = [help ? `${id}_help` : "", error !== undefined ? `${id}_error` : ""].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card">
      <div className="card-body">
        <h3 className="text-lg font-semibold text-foreground mb-6">{title}</h3>
        {children}
      </div>
    </div>
  );
}

function Override({
  name,
  label,
  help,
  choices,
  value,
  error,
}: {
  name: string;
  label: string;
  help?: string;
  choices: Choice[];
  value: boolean | null;
  error: string | undefined;
}) {
  const id = `id_${name}`;
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <select
        id={id}
        name={name}
        defaultValue={choiceOf(value)}
        aria-invalid={error !== undefined}
        aria-describedby={described(id, help !== undefined, error)}
        className={INPUT}
      >
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
      {help !== undefined && <Help id={id}>{help}</Help>}
      <FieldError id={id} error={error} />
    </div>
  );
}

function Switch({
  name,
  label,
  help,
  checked,
}: {
  name: string;
  label: string;
  help: string;
  checked: boolean;
}) {
  const id = `id_${name}`;
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        name={name}
        type="checkbox"
        defaultChecked={checked}
        aria-describedby={`${id}_help`}
        className="mt-1 size-4 rounded border-border"
      />
      <div>
        <label htmlFor={id} className="text-sm font-medium text-foreground-secondary">
          {label}
        </label>
        <Help id={id}>{help}</Help>
      </div>
    </div>
  );
}

function TextField({
  name,
  label,
  value,
  help,
  error,
  rows,
  markdown = false,
}: {
  name: string;
  label: ReactNode;
  value: string;
  help?: string;
  error: string | undefined;
  rows?: number;
  /** Django's `MarkdownTextarea` widget. */
  markdown?: boolean;
}) {
  const id = `id_${name}`;
  const shared = {
    id,
    name,
    defaultValue: value,
    "aria-invalid": error !== undefined,
    "aria-describedby": described(id, help !== undefined, error),
    className: INPUT,
  };
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {markdown ? (
        <MarkdownTextarea
          id={id}
          name={name}
          rows={rows}
          defaultValue={value}
          describedBy={shared["aria-describedby"]}
          invalid={error !== undefined}
          published
        />
      ) : rows === undefined ? (
        <input type="text" {...shared} />
      ) : (
        <textarea rows={rows} {...shared} />
      )}
      {help !== undefined && <Help id={id}>{help}</Help>}
      <FieldError id={id} error={error} />
    </div>
  );
}

function DateField({
  name,
  label,
  value,
  error,
}: {
  name: string;
  label: ReactNode;
  value: string;
  error: string | undefined;
}) {
  const id = `id_${name}`;
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        type="datetime-local"
        required
        defaultValue={value}
        aria-invalid={error !== undefined}
        aria-describedby={described(id, false, error)}
        className={INPUT}
      />
      <FieldError id={id} error={error} />
    </div>
  );
}

/** Django's Visibility card: the time belongs to "Publish at" alone, so it shows only while
 * that one is picked. */
function Visibility({
  props,
  errors,
  t,
}: {
  props: Props;
  errors: Errors;
  t: (msgid: string) => string;
}) {
  const [choice, setChoice] = useState<string>(props.publication);
  const id = "id_publication_time";
  return (
    <Card title={t("Visibility")}>
      <div className="space-y-6">
        <fieldset>
          <legend className={LABEL}>{t("Who can see the event")}</legend>
          <div className="space-y-2">
            {props.publicationChoices.map((option) => (
              <label key={option.value} className="flex items-start gap-2 text-sm text-foreground">
                <input
                  type="radio"
                  name="publication"
                  value={option.value}
                  checked={choice === option.value}
                  onChange={() => setChoice(option.value)}
                  className="mt-1"
                />
                {option.label}
              </label>
            ))}
          </div>
          <FieldError id="id_publication" error={errors.publication} />
        </fieldset>
        {choice === "scheduled" && (
          <div>
            <label htmlFor={id} className={LABEL}>
              {t("Publish at")}
            </label>
            <input
              id={id}
              name="publication_time"
              type="datetime-local"
              defaultValue={props.publicationTime}
              aria-invalid={errors.publication_time !== undefined}
              aria-describedby={described(id, true, errors.publication_time)}
              className={INPUT}
            />
            <Help id={id}>{t("Leave empty to keep the event hidden until you pick a time.")}</Help>
            <FieldError id={id} error={errors.publication_time} />
          </div>
        )}
      </div>
    </Card>
  );
}

function Dates({
  props,
  errors,
  t,
}: {
  props: Props;
  errors: Errors;
  t: (msgid: string) => string;
}) {
  return (
    <Card title={t("Event Dates")}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <DateField
          name="start_time"
          label={required(t, t("Start time"))}
          value={props.startTime}
          error={errors.start_time}
        />
        <DateField
          name="end_time"
          label={required(t, t("End time"))}
          value={props.endTime}
          error={errors.end_time}
        />
      </div>
    </Card>
  );
}

function Basics({
  props,
  errors,
  onCover,
  onLogo,
  t,
}: {
  props: Props;
  errors: Errors;
  onCover: (picked: Picked) => void;
  onLogo: (picked: Picked) => void;
  t: (msgid: string) => string;
}) {
  const { settings } = props;
  return (
    <Card title={t("Basic Information")}>
      <div className="space-y-6">
        <TextField name="name" label={t("Event Name")} value={settings.name} error={errors.name} />
        <div>
          <p className={LABEL}>{t("Cover image")}</p>
          <Dropzone
            id="id_cover_image"
            name="cover_image"
            label={t("Cover image")}
            accept={props.coverAccept}
            initialUrl={props.coverUrl ?? ""}
            initialName={settings.coverImageOriginalName}
            error={errors.cover_image}
            crop="top-and-bottom"
            onPick={onCover}
            t={t}
          />
          <Help id="id_cover_image">
            {t(
              "1920×1080 (16:9) works best. We crop the top and bottom, so keep the subject in the middle and leave text out. Max 8 MB. JPG, PNG, WebP, or AVIF.",
            )}{" "}
            <CoverDesignerLink
              inputId="id_cover_image"
              locale={props.shell.locale}
              designsUrl={`/panel/event/${props.chrome.event.slug}/settings/cover-designs/`}
              t={t}
            />
          </Help>
          {/* How the designer made the cover, posted beside it; kept for the next edition. */}
          <input type="hidden" name="cover_design" />
          <input type="file" name="cover_design_assets" multiple hidden tabIndex={-1} />
        </div>
        <TextField
          name="slug"
          label={required(t, t("Slug"))}
          value={settings.slug}
          help={t("URL identifier for this event. Must be unique.")}
          error={errors.slug}
        />
        <TextField
          name="description"
          label={t("Description")}
          value={settings.description}
          help={t("Aim for about 230 characters.")}
          error={errors.description}
          rows={3}
          markdown
        />
        <TextField
          name="address"
          label={t("Address")}
          value={settings.address}
          help={t("Venue address, two lines at most. Shown with a map link.")}
          error={errors.address}
          rows={2}
        />
        <div>
          <p className={LABEL}>{t("Logo")}</p>
          <Dropzone
            id="id_logo"
            name="logo"
            label={t("Logo")}
            accept={props.logoAccept}
            initialUrl={props.logoUrl ?? ""}
            initialName={settings.logoOriginalName}
            error={errors.logo}
            contain
            onPick={onLogo}
            t={t}
          />
          <Help id="id_logo">
            {t("Shown on the printable schedule. Max 8 MB. JPG, PNG, WebP, AVIF, or SVG.")}
          </Help>
        </div>
      </div>
    </Card>
  );
}

function Defaults({
  props,
  errors,
  t,
  tc,
}: {
  props: Props;
  errors: Errors;
  t: (msgid: string) => string;
  tc: (context: string, msgid: string) => string;
}) {
  const { settings } = props;
  return (
    <>
      <Card title={t("Facilitator permissions")}>
        <Override
          name="allow_facilitator_session_edit"
          label={t("Facilitators editing their own sessions")}
          choices={props.editChoices}
          value={settings.allowFacilitatorSessionEdit}
          error={errors.allow_facilitator_session_edit}
        />
      </Card>
      <Card title={t("Spaces")}>
        <Override
          name="require_session_space"
          label={t("A space for every scheduled session")}
          help={t(
            "Optional suits a meetup that only needs a time: sessions can be placed without a room.",
          )}
          choices={props.spaceChoices}
          value={settings.requireSessionSpace}
          error={errors.require_session_space}
        />
      </Card>
      <Card title={t("Schedule confirmation")}>
        <Switch
          name="auto_confirm_sessions"
          label={t("Automatically confirm program items once scheduled")}
          help={t(
            "When on, a program item is confirmed the moment it is placed on the schedule. Turn off to confirm items manually.",
          )}
          checked={settings.autoConfirmSessions}
        />
      </Card>
      <Card title={t("Session cards")}>
        <Switch
          name="use_session_cover_placeholders"
          label={t("Use placeholder images for sessions without a cover image")}
          help={t("When off, sessions without uploaded images are shown as text-only cards.")}
          checked={settings.useSessionCoverPlaceholders}
        />
      </Card>
      <Card title={t("Attendee label")}>
        <Switch
          name="use_participants_label"
          label={t('Label the attendee count "Participants" instead of "Players"')}
          help={t(
            "Turn on for non-gaming events so the public page counts participants rather than players.",
          )}
          checked={settings.useParticipantsLabel}
        />
      </Card>
      <Card title={t("Chat")}>
        <Override
          name="parley_enabled"
          label={t("Event chat")}
          help={t(
            "When on, everyone with a place or on a waitlist, the hosts and the organizers share one chat. Turning it off closes it at once.",
          )}
          choices={[
            {
              value: "",
              label: t("Use sphere default (currently: {})").replace(
                "{}",
                props.chatDefault ? tc("event chat", "on") : tc("event chat", "off"),
              ),
            },
            { value: "true", label: tc("event chat", "On") },
            { value: "false", label: tc("event chat", "Off") },
          ]}
          value={settings.parleyEnabled}
          error={errors.parley_enabled}
        />
      </Card>
    </>
  );
}

/** Django's `panel/settings.html`, the General tab. */
/** Django's `panel/parts/_event_deletion.html`: the ballot the sphere's managers fill in. */
function DeletionCard({
  ballot,
  eventName,
  error,
  t,
  n,
}: {
  ballot: DeletionBallot;
  eventName: string;
  error: string | undefined;
  t: ReturnType<typeof translator>["t"];
  n: ReturnType<typeof translator>["n"];
}) {
  const [busy, setBusy] = useState(false);
  const post = (url: string, data: Record<string, string>) =>
    router.post(url, data, {
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  const missing = ballot.missingAfterViewer;
  const [button, message] =
    ballot.nextStep === "delete"
      ? [t("Delete event"), t("It disappears for everyone at once.")]
      : ballot.nextStep === "approve"
        ? [
            t("Approve deletion"),
            n(
              "It is deleted once %(missing)s more manager approves.",
              "It is deleted once %(missing)s more managers approve.",
              missing,
              { missing },
            ),
          ]
        : [
            t("Request deletion"),
            n(
              "The other managers get a notification. It is deleted once %(missing)s more manager approves.",
              "The other managers get a notification. It is deleted once %(missing)s more managers approve.",
              missing,
              { missing },
            ),
          ];
  const label = t("Type the event's name to confirm: %(name)s", { name: eventName });
  return (
    <section
      id="event-deletion"
      className="card max-w-2xl mt-6"
      aria-labelledby="event-deletion-title"
    >
      <div className="card-body space-y-4">
        <h3 id="event-deletion-title" className="text-lg font-semibold text-foreground">
          {t("Delete event")}
        </h3>
        <p className="text-sm text-foreground-secondary">
          {t(
            "The event, its programme and its enrollments disappear for everyone. Site staff can bring it back on request.",
          )}
        </p>
        {ballot.approvalsNeeded > 1 && (
          <p className="text-sm text-foreground-secondary">
            {n(
              "It takes %(needed)s of the sphere's %(managers)s managers to approve.",
              "It takes %(needed)s of the sphere's %(managers)s managers to approve.",
              ballot.approvalsNeeded,
              { needed: ballot.approvalsNeeded, managers: ballot.managerCount },
            )}
          </p>
        )}
        {ballot.approvals.length > 0 && (
          <div>
            <h4 className="text-sm font-medium text-foreground">
              {t("Approved %(approved)s of %(needed)s", {
                approved: ballot.approvals.length,
                needed: ballot.approvalsNeeded,
              })}
            </h4>
            <ul className="mt-2 space-y-1 text-sm text-foreground-secondary">
              {ballot.approvals.map((approval) => (
                <li key={`${approval.name}-${approval.approvedAt}`}>
                  <span className="text-foreground" data-ph-mask>
                    {approval.name}
                  </span>{" "}
                  · <time dateTime={approval.approvedAt}>{approval.approvedLabel}</time>
                </li>
              ))}
            </ul>
          </div>
        )}
        {ballot.nextStep === "watch" ? (
          <p className="text-sm text-foreground-secondary">
            {t("Only sphere managers can approve deleting an event.")}
          </p>
        ) : ballot.nextStep === "withdraw" ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              post(ballot.withdrawUrl, {});
            }}
          >
            <button type="submit" className="btn btn-secondary px-4 py-2 text-sm" disabled={busy}>
              {t("Withdraw my approval")}
            </button>
          </form>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const typed = new FormData(event.currentTarget).get("event_name");
              post(ballot.approveUrl, { event_name: String(typed ?? "") });
            }}
            noValidate
          >
            <p className="text-sm text-foreground-secondary">{message}</p>
            <div>
              <label htmlFor="id_event_name" className={LABEL}>
                {label}
                <RequiredMark t={t} />
              </label>
              <input
                id="id_event_name"
                name="event_name"
                type="text"
                autoComplete="off"
                spellCheck={false}
                required
                className={INPUT}
                aria-invalid={error !== undefined || undefined}
                aria-describedby={error === undefined ? undefined : "id_event_name_error"}
              />
              <FieldError id="id_event_name" error={error} />
            </div>
            <button type="submit" className="btn btn-danger" disabled={busy}>
              <Icon icon={trashMini} className="w-4 h-4" />
              <span className="btn-label">{button}</span>
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

export default function EventSettings(props: Props) {
  const { shell, chrome } = props;
  const { t, n, tc } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [cover, setCover] = useState<Picked>(UNPICKED);
  // Django reloads the page after a save; remounting the fields drops what the last save sent
  // (and the cover designer's hold on the old file input) the same way.
  const [saves, setSaves] = useState(0);
  const [logo, setLogo] = useState<Picked>(UNPICKED);
  const [busy, setBusy] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = new FormData();
    for (const [key, value] of form) {
      if (typeof value === "string") data.set(key, value);
    }
    for (const image of form.getAll("cover_design_assets")) {
      if (image instanceof File && image.size > 0) data.append("cover_design_assets[]", image);
    }
    if (cover.file) data.set("cover_image", cover.file);
    else if (cover.clear) data.set("cover_image-clear", "on");
    if (logo.file) data.set("logo", logo.file);
    else if (logo.clear) data.set("logo-clear", "on");
    router.post(`/panel/event/${chrome.event.slug}/settings/`, data, {
      forceFormData: true,
      preserveState: true,
      preserveScroll: true,
      onStart: () => setBusy(true),
      onSuccess: () => {
        setCover(UNPICKED);
        setLogo(UNPICKED);
        setSaves((count) => count + 1);
      },
      onFinish: () => setBusy(false),
    });
  };

  const save = (
    <button
      type="submit"
      form="settings-form"
      className="btn btn-primary px-4 py-2 text-sm"
      disabled={busy}
    >
      <Icon icon={checkOutline} className="w-4 h-4" />
      <span className="btn-label">{t("Save Settings")}</span>
    </button>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Event Settings")}
      subtitle={chrome.event.name}
      actions={save}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "general", t)}>
        <form id="settings-form" onSubmit={submit} className="max-w-2xl space-y-6">
          <Basics
            key={saves}
            props={props}
            errors={errors}
            onCover={setCover}
            onLogo={setLogo}
            t={t}
          />
          <Visibility props={props} errors={errors} t={t} />
          <Dates props={props} errors={errors} t={t} />
          <Defaults props={props} errors={errors} t={t} tc={tc} />
        </form>
        <DeletionCard
          ballot={props.deletion}
          eventName={chrome.event.name}
          error={errors.event_name}
          t={t}
          n={n}
        />
      </TabShell>
    </PanelLayout>
  );
}
