import { router } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { ImportIntegration } from "../../generated/ImportIntegration";
import type { ImportRunState } from "../../generated/ImportRunState";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import {
  arrowDownTrayOutline,
  arrowPathOutline,
  beakerOutline,
  checkOutline,
  plusOutline,
  xMarkOutline,
} from "../../components/icons";
import { ImportShell, formFields } from "../../components/ImportShell";
import { type Translate, translator } from "../../i18n";
import { type Chrome } from "../../layouts/Panel";
import { Button, Pressable } from "../../tessera/Button";
import { ConfirmDialog } from "../../tessera/Dialog";
import { HiddenInput, Input } from "../../tessera/Input";
import { Select } from "../../tessera/Select";

/** Django's `panel/_column_key_picker.html`: chips for a set of sheet columns. */
function ColumnKeyPicker({
  name,
  label,
  help,
  initial,
  available,
  noCandidates,
  t,
}: {
  name: string;
  label: string;
  help: string;
  initial: string[];
  available: string[];
  noCandidates: string;
  t: Translate["t"];
}) {
  const [chosen, setChosen] = useState(initial);
  const [picked, setPicked] = useState("");
  const offered = available.filter((column) => !chosen.includes(column));
  return (
    <div>
      <p className="mb-1 text-sm font-medium text-foreground">{label}</p>
      <p className="mb-2 text-xs text-foreground-muted">{help}</p>
      {available.length === 0 ? (
        <p className="text-xs text-foreground-muted">{noCandidates}</p>
      ) : (
        <div className="space-y-2">
          <ul className="flex flex-wrap gap-2" aria-label={label}>
            {chosen.map((column) => (
              <li
                key={column}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-bg-secondary px-3 py-1 text-sm text-foreground-secondary"
              >
                <HiddenInput name={name} value={column} />
                <span className="truncate" title={column}>
                  {column}
                </span>
                <Pressable
                  aria-label={t("Remove %(col)s", { col: column })}
                  onClick={() => setChosen((held) => held.filter((kept) => kept !== column))}
                  className="ml-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-foreground-muted hover:bg-bg-tertiary hover:text-foreground"
                >
                  <Icon icon={xMarkOutline} className="w-3 h-3" />
                </Pressable>
              </li>
            ))}
            {chosen.length === 0 && (
              <li className="text-xs text-foreground-muted">{t("No columns selected.")}</li>
            )}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={label}
              value={picked}
              onChange={(event) => setPicked(event.target.value)}
              className="max-w-xs truncate"
            >
              <option value="">{t("Add column…")}</option>
              {offered.map((column) => (
                <option key={column} value={column}>
                  {column}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="secondary"
              size="btn"
              icon={plusOutline}
              className="gap-3"
              onClick={() => {
                if (picked === "" || chosen.includes(picked)) return;
                setChosen((held) => [...held, picked]);
                setPicked("");
              }}
            >
              {t("Add")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One of the run tab's actions: what it does, and its button. */
function ActionRow({
  title,
  help,
  children,
}: {
  title: string;
  help: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-sm text-foreground-muted">{help}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">{children}</div>
    </div>
  );
}

type Asking = { action: string; message: string } | null;

function RunTab({
  state,
  base,
  translate,
}: {
  state: ImportRunState;
  base: string;
  translate: Translate;
}) {
  const { t, n } = translate;
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Asking>(null);
  const post = (action: string, fields: Record<string, string | string[]> = {}) =>
    router.post(`${base}/${action}`, fields, {
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  const saveSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    post("settings/", formFields(event.currentTarget));
  };
  const button = (
    action: string,
    label: string,
    icon: typeof checkOutline,
    { primary = false, confirm = null }: { primary?: boolean; confirm?: string | null } = {},
  ) => (
    <Button
      type="button"
      variant={primary ? "primary" : "secondary"}
      size="btn"
      icon={icon}
      disabled={busy}
      className="flex gap-4"
      onClick={() => (confirm === null ? post(action) : setAsking({ action, message: confirm }))}
    >
      {label}
    </Button>
  );
  return (
    <>
      {/* NOTE: the dialog sits outside the stack, as its closed box would still take a gap. */}
      <div className="space-y-6">
        <form
          method="post"
          onSubmit={saveSettings}
          className="card max-w-3xl space-y-6 p-4 sm:p-5"
          aria-label={t("Save settings")}
        >
          <div>
            <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="header_row">
              {t("Header row")}
            </label>
            <p className="mb-2 text-xs text-foreground-muted">
              {t(
                "The 1-indexed sheet row whose cells become the column keys. Row 1 is the first row in the sheet; everything above this row is ignored.",
              )}
            </p>
            <Input
              bare
              type="number"
              id="header_row"
              name="header_row"
              defaultValue={String(Number(state.headerRow))}
              min={1}
              required
              className="w-32 rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
          <ColumnKeyPicker
            name="unique_key_columns"
            label={t("Unique key columns")}
            help={t(
              "Columns whose values together identify a row uniquely. Retry uses them to find the same row again after the sheet shifts.",
            )}
            initial={state.uniqueKeyColumns}
            available={state.availableColumns}
            noCandidates={t(
              "Map the form's questions first — the saved columns will appear here as unique-key candidates.",
            )}
            t={t}
          />
          <ColumnKeyPicker
            name="facilitator_key_columns"
            label={t("Facilitator identity columns")}
            help={t(
              "Columns whose values identify a facilitator across rows (e.g. an email). Import dedupes on them, so a renamed facilitator stays one record. Leave empty to match by display name.",
            )}
            initial={state.facilitatorKeyColumns}
            available={state.availableColumns}
            noCandidates={t(
              "Map the form's questions first — the saved columns will appear here as facilitator-key candidates.",
            )}
            t={t}
          />
          <div className="flex justify-end">
            <Button size="btn" icon={checkOutline} disabled={busy} className="gap-3">
              {t("Save settings")}
            </Button>
          </div>
        </form>
        <div className="card max-w-3xl divide-y divide-border">
          <ActionRow
            title={t("Form fields")}
            help={
              <>
                {state.fieldsImported
                  ? n(
                      "Imported: %(count)s question.",
                      "Imported: %(count)s questions.",
                      state.fieldsCount,
                    )
                  : t("Not imported yet.")}{" "}
                {state.mappingTotal > 0 &&
                  t("%(confirmed)s of %(total)s mapped questions confirmed.", {
                    confirmed: state.mappingConfirmed,
                    total: state.mappingTotal,
                  })}
              </>
            }
          >
            {state.fieldsImported &&
              button("do/import-missing-fields/", t("Import missing fields"), plusOutline)}
            {button(
              "do/refetch/",
              state.fieldsImported ? t("Reimport fields") : t("Import fields"),
              arrowPathOutline,
              {
                confirm: state.fieldsImported
                  ? t(
                      "Reimport the form? This drops every confirmation (%(confirmed)s of %(mappings)s confirmed) and rebuilds the question list. Mappings and field definitions are preserved.",
                      { confirmed: state.mappingConfirmed, mappings: state.mappingTotal },
                    )
                  : null,
              },
            )}
          </ActionRow>
          <ActionRow
            title={t("Test import (one row)")}
            help={t(
              "Import one random response so you can eyeball the recipe. Delete it before the full run.",
            )}
          >
            {button("do/test/", t("Test import (one row)"), beakerOutline)}
          </ActionRow>
          <ActionRow
            title={t("Run import")}
            help={t("Create a proposal from every response using the saved recipe.")}
          >
            {button("do/run/", t("Run import"), arrowDownTrayOutline, { primary: true })}
          </ActionRow>
          <ActionRow
            title={t("Apply field layout")}
            help={t(
              "Add newly mapped fields and drop values for fields removed from the recipe across every imported proposal. Existing values for retained fields are left untouched. Orphan field definitions on the event are pruned at the end.",
            )}
          >
            {button("do/apply-field-layout/", t("Apply field layout"), arrowPathOutline, {
              confirm: t(
                "Apply the current field layout to every imported proposal? Values for fields no longer mapped will be deleted.",
              ),
            })}
          </ActionRow>
        </div>
      </div>
      <ConfirmDialog
        open={asking !== null}
        message={asking?.message ?? ""}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Confirm") }}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          if (asking !== null) post(asking.action);
        }}
      />
    </>
  );
}

/** Django's `panel/import-run.html`: the sheet settings and the import's actions. */
export default function ImportRun({
  shell,
  chrome,
  integration,
  state,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: ImportIntegration | null;
  state: ImportRunState | null;
}) {
  const translate = translator(shell.locale);
  return (
    <ImportShell shell={shell} chrome={chrome} integration={integration} tab="run">
      {(_, base) =>
        state === null ? null : (
          <RunTab key={JSON.stringify(state)} state={state} base={base} translate={translate} />
        )
      }
    </ImportShell>
  );
}
