import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useEffect, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { KonwencikIntegration } from "../../generated/KonwencikIntegration";
import type { KonwencikLastRun } from "../../generated/KonwencikLastRun";
import type { KonwencikPreview } from "../../generated/KonwencikPreview";
import type { KonwencikRow } from "../../generated/KonwencikRow";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import {
  arrowUpTrayOutline,
  checkOutline,
  exclamationTriangleOutline,
} from "../../components/icons";
import { type Translate, translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { Field, FieldError, FieldScope, HelpText } from "../../tessera/Field";
import { HiddenInput, Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";

const validColor = /^#[0-9a-f]{6}$/i;

type IconClass = (icon: string) => string;
type Errors = Record<string, string | undefined>;

function RowError({ id, error }: { id: string; error: string | undefined }) {
  return (
    <FieldError bare id={id} className="mt-1 text-xs text-danger" role="alert">
      {error}
    </FieldError>
  );
}

/** Django's `components/icon-field.html`: the text input with the glyph it names. */
function IconField({
  index,
  value,
  onChange,
  iconClass,
  error,
  t,
}: {
  index: number;
  value: string;
  onChange: (value: string) => void;
  iconClass: IconClass | null;
  error: string | undefined;
  t: (msgid: string) => string;
}) {
  const icon = value.trim();
  const className = iconClass === null ? "" : iconClass(icon);
  const status =
    iconClass === null || className !== ""
      ? ""
      : icon === ""
        ? t("No icon")
        : t("Preview unavailable for this icon");
  return (
    <Field name={`icons-${index}-icon`} label={t("Icon")} error={error}>
      <div data-icon-field>
        <div className="relative">
          <span
            className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xl text-foreground"
            aria-hidden="true"
          >
            <i data-icon-field-glyph className={className} />
          </span>
          <Input
            value={value}
            maxLength={64}
            spellCheck={false}
            onChange={(event) => onChange(event.target.value)}
            className="h-11 pr-11"
          />
        </div>
        <p className="mt-1 text-xs text-foreground-secondary" data-icon-field-status role="status">
          {status}
        </p>
      </div>
    </Field>
  );
}

/** Django's `components/color-field.html`: a hex text input, with the native picker shown
 * once script runs. */
function ColorField({
  index,
  value,
  onChange,
  scripted,
  error,
  t,
}: {
  index: number;
  value: string;
  onChange: (value: string) => void;
  scripted: boolean;
  error: string | undefined;
  t: (msgid: string) => string;
}) {
  const name = `colors-${index}-color`;
  const valid = validColor.test(value.trim());
  return (
    <div className="flex flex-col gap-y-0.5 not-last:mb-4">
      <Label htmlFor={`id_${name}`}>{t("Background")}</Label>
      <div className="relative" data-color-field>
        <FieldScope name={name} error={error}>
          <Input
            value={value}
            placeholder="#rrggbb"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onChange(event.target.value)}
            className="h-11 pr-14 placeholder:text-foreground-secondary"
          />
        </FieldScope>
        <Input
          bare
          type="color"
          className="absolute inset-y-0 right-0 size-11 cursor-pointer rounded-r-lg border-0 bg-transparent p-1 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-0 [&::-moz-color-swatch]:rounded-md [&::-moz-color-swatch]:border-0"
          aria-label={`${t("Background")} — ${t("Color picker")}`}
          value={valid ? value.trim() : "#000000"}
          style={valid ? undefined : { opacity: 0.5 }}
          onChange={(event) => onChange(event.target.value)}
          hidden={!scripted}
        />
      </div>
      <FieldScope name={name} error={error}>
        <FieldError />
      </FieldScope>
    </div>
  );
}

function OverrideSelect({
  name,
  title,
  choices,
  chosen,
  error,
}: {
  name: string;
  title: string;
  choices: Choice[];
  chosen: string;
  error: string | undefined;
}) {
  return (
    <Field name={name} label={title} error={error}>
      <Select defaultValue={chosen} options={choices} />
    </Field>
  );
}

function LastRun({ run, n, t }: { run: KonwencikLastRun; n: Translate["n"]; t: Translate["t"] }) {
  return (
    <div className="card">
      <div className="card-body flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-sm font-medium text-foreground">{t("Last export")}</h2>
        <p className={`text-sm ${run.ok ? "text-foreground-secondary" : "text-danger"}`}>
          {run.ok
            ? n(
                "%(when)s — %(counter)s session written.",
                "%(when)s — %(counter)s sessions written.",
                run.rowsWritten,
                { when: run.time },
              )
            : t("%(when)s — failed: %(hint)s", { when: run.time, hint: run.errorHint })}
        </p>
        {run.tooLong > 0 && (
          <p className="text-sm text-warning">
            {n(
              "%(counter)s session skipped: longer than a day.",
              "%(counter)s sessions skipped: longer than a day.",
              run.tooLong,
            )}
          </p>
        )}
        {run.internalTracks > 0 && (
          <p className="text-sm text-warning">
            {n(
              "%(counter)s session skipped: every block it is in is internal.",
              "%(counter)s sessions skipped: every block they are in is internal.",
              run.internalTracks,
            )}
          </p>
        )}
      </div>
    </div>
  );
}

/** Django's `panel/konwencik-export-settings.html`: icons per attraction kind, colours per
 * public track with the cells Konwencik will draw, the two overrides and the sync switch. */
export default function KonwencikExport({
  shell,
  chrome,
  integration,
  lastRun = null,
  icons = [],
  colors = [],
  previews = [],
  fieldChoices = [],
  photoUrlField = "",
  iconField = "",
  syncEnabled = false,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: KonwencikIntegration | null;
  lastRun?: KonwencikLastRun | null;
  icons?: KonwencikRow[];
  colors?: KonwencikRow[];
  previews?: KonwencikPreview[];
  fieldChoices?: Choice[];
  photoUrlField?: string;
  iconField?: string;
  syncEnabled?: boolean;
}) {
  const { t, n } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [iconValues, setIconValues] = useState(icons.map((row) => row.value));
  const [colorValues, setColorValues] = useState(colors.map((row) => row.value));
  const [iconClass, setIconClass] = useState<IconClass | null>(null);
  const [scripted, setScripted] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setScripted(true);
    if (integration === null) return;
    void import("../../konwencik/icons").then((module) => setIconClass(() => module.iconClass));
  }, [integration]);
  const title = t("Konwencik export");
  if (integration === null) {
    return (
      <PanelLayout
        shell={shell}
        chrome={chrome}
        active="export"
        title={title}
        subtitle={chrome.event.name}
      >
        <div className="panel-bleed">
          <div className="card p-8 text-center">
            <p className="text-foreground-secondary">
              {t(
                "No Konwencik export yet. Add one in Settings → Integrations to publish this event's schedule to a Konwencik spreadsheet.",
              )}
            </p>
          </div>
        </div>
      </PanelLayout>
    );
  }
  const action = `/panel/event/${chrome.event.slug}/export/${integration.id}/`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    data.delete("csrfmiddlewaretoken");
    router.post(
      action,
      Object.fromEntries([...data.entries()].map(([key, value]) => [key, String(value)])),
      {
        preserveState: true,
        preserveScroll: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  const run = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      `${action}run/`,
      {},
      { onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  const actions = (
    <div className="flex items-center gap-2">
      <form method="post" action={`${action}run/`} onSubmit={run}>
        <CsrfField />
        <Button variant="secondary" icon={arrowUpTrayOutline} disabled={busy}>
          {t("Export now")}
        </Button>
      </form>
      <Button form="konwencik-settings-form" icon={checkOutline} disabled={busy}>
        {t("Save")}
      </Button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="export"
      title={title}
      subtitle={<span className="text-foreground-secondary">{integration.displayName}</span>}
      actions={actions}
    >
      <div className="panel-bleed">
        <div className="max-w-5xl space-y-6">
          <div className="card">
            <div className="card-body flex gap-3">
              <Icon icon={exclamationTriangleOutline} className="w-5 h-5 shrink-0 text-warning" />
              <p className="text-sm text-foreground-secondary">
                {t(
                  "The Konwencik tab is rewritten as plain text on every run. Do not put formulas, notes or hand-typed rows in it — they are lost on the next export. Other tabs in the spreadsheet are never touched.",
                )}
              </p>
            </div>
          </div>
          {lastRun !== null && <LastRun run={lastRun} n={n} t={t} />}
          <form
            id="konwencik-settings-form"
            method="post"
            action={action}
            className="space-y-6"
            data-konwencik-preview
            onSubmit={submit}
          >
            <CsrfField />
            <div className="card">
              <div className="card-body space-y-4">
                <h2 className="text-lg font-medium text-foreground">{t("Attraction kinds")}</h2>
                <p className="text-sm text-foreground-secondary">
                  {t("Konwencik's own notation, for example fa.gamepad.")}
                </p>
                <HiddenInput name="icons-TOTAL_FORMS" value={icons.length} />
                <HiddenInput name="icons-INITIAL_FORMS" value={icons.length} />
                {icons.length === 0 && (
                  <p className="text-sm text-foreground-secondary">
                    {t(
                      "No attraction kinds yet. Add one in the event settings to give it an icon.",
                    )}
                  </p>
                )}
                {icons.map((row, index) => (
                  <div
                    key={row.pk}
                    className="grid gap-2 sm:grid-cols-3 sm:items-start"
                    data-konwencik-category-row={index}
                    role="group"
                    aria-labelledby={`category-label-${index}`}
                  >
                    <p
                      id={`category-label-${index}`}
                      className="text-sm font-medium text-foreground sm:pt-2"
                    >
                      {row.name}
                    </p>
                    <div className="sm:col-span-2">
                      <HiddenInput name={`icons-${index}-pk`} value={row.pk} />
                      <RowError
                        id={`id_icons-${index}-pk-error`}
                        error={errors[`icons-${index}-pk`]}
                      />
                      <IconField
                        index={index}
                        value={iconValues[index] ?? ""}
                        onChange={(value) =>
                          setIconValues((values) =>
                            values.map((old, at) => (at === index ? value : old)),
                          )
                        }
                        iconClass={iconClass}
                        error={errors[`icons-${index}-icon`]}
                        t={t}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="card">
              <div className="card-body space-y-4">
                <h2 className="text-lg font-medium text-foreground">{t("Tracks")}</h2>
                <HiddenInput name="colors-TOTAL_FORMS" value={colors.length} />
                <HiddenInput name="colors-INITIAL_FORMS" value={colors.length} />
                {colors.length === 0 && (
                  <p className="text-sm text-foreground-secondary">
                    {t(
                      "No public tracks yet. A session with no public track is exported without a track.",
                    )}
                  </p>
                )}
                {colors.map((row, trackIndex) => {
                  const color = (colorValues[trackIndex] ?? "").trim();
                  const shown = validColor.test(color);
                  return (
                    <div
                      key={row.pk}
                      className="grid gap-2 sm:grid-cols-3 sm:items-start"
                      data-konwencik-track-row={trackIndex}
                      role="group"
                      aria-labelledby={`track-label-${trackIndex}`}
                    >
                      <p
                        id={`track-label-${trackIndex}`}
                        className="text-sm font-medium text-foreground sm:pt-2"
                      >
                        {row.name}
                      </p>
                      <div className="sm:col-span-2">
                        <HiddenInput name={`colors-${trackIndex}-pk`} value={row.pk} />
                        <RowError
                          id={`id_colors-${trackIndex}-pk-error`}
                          error={errors[`colors-${trackIndex}-pk`]}
                        />
                        <ColorField
                          index={trackIndex}
                          value={colorValues[trackIndex] ?? ""}
                          onChange={(value) =>
                            setColorValues((values) =>
                              values.map((old, at) => (at === trackIndex ? value : old)),
                            )
                          }
                          scripted={scripted}
                          error={errors[`colors-${trackIndex}-color`]}
                          t={t}
                        />
                        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-3" aria-label={row.name}>
                          {previews
                            .filter((preview) => preview.trackIndex === trackIndex)
                            .map((preview) => {
                              const icon = (iconValues[preview.categoryIndex] ?? "").trim();
                              const className = iconClass === null ? "" : iconClass(icon);
                              const status =
                                iconClass === null
                                  ? ""
                                  : icon === ""
                                    ? t("No icon")
                                    : className === ""
                                      ? t("Preview unavailable for this icon")
                                      : icon;
                              return (
                                <li
                                  key={preview.categoryIndex}
                                  className="flex min-w-0 items-center gap-3"
                                  hidden={!scripted || !shown}
                                >
                                  <span
                                    className="flex size-12 shrink-0 items-center justify-center rounded-lg text-xl"
                                    data-konwencik-cell
                                    data-category-index={preview.categoryIndex}
                                    data-track-index={preview.trackIndex}
                                    style={{
                                      backgroundColor: shown ? color : undefined,
                                      color: "#ffffff",
                                    }}
                                  >
                                    <i
                                      data-konwencik-cell-icon
                                      aria-hidden="true"
                                      className={className}
                                    />
                                  </span>
                                  <span className="min-w-0 text-sm">
                                    <span className="block break-words font-medium text-foreground">
                                      {preview.category}
                                    </span>
                                    <span
                                      className="block text-xs text-foreground-secondary"
                                      data-konwencik-icon-status
                                    >
                                      {status}
                                    </span>
                                  </span>
                                </li>
                              );
                            })}
                        </ul>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="card">
              <div className="card-body space-y-4">
                <h2 className="text-lg font-medium text-foreground">{t("Overrides")}</h2>
                <p className="text-sm text-foreground-secondary">
                  {t(
                    "A session field whose answer replaces the value the export would otherwise write.",
                  )}
                </p>
                <OverrideSelect
                  name="photo_url_field"
                  title={t("Photo link field")}
                  choices={fieldChoices}
                  chosen={photoUrlField}
                  error={errors.photo_url_field}
                />
                <OverrideSelect
                  name="icon_field"
                  title={t("Icon field")}
                  choices={fieldChoices}
                  chosen={iconField}
                  error={errors.icon_field}
                />
              </div>
            </div>
            <div className="card">
              <div className="card-body space-y-4">
                <h2 className="text-lg font-medium text-foreground">{t("Synchronisation")}</h2>
                <FieldScope
                  name="sync_enabled"
                  help={t("Re-exports the schedule periodically until the event is over.")}
                  error={errors.sync_enabled}
                >
                  <div className="flex flex-col gap-y-0.5 not-last:mb-4">
                    <Checkbox
                      label={t("Keep the Konwencik tab in sync")}
                      defaultChecked={syncEnabled}
                    />
                    <HelpText />
                    <FieldError />
                  </div>
                </FieldScope>
              </div>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
