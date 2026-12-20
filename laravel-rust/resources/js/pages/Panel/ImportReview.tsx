import { Link, router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ImportEditNav } from "../../generated/ImportEditNav";
import type { ImportIntegration } from "../../generated/ImportIntegration";
import type { ImportRecipeRow } from "../../generated/ImportRecipeRow";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import {
  arrowUturnLeftOutline,
  checkOutline,
  chevronLeftOutline,
  chevronRightOutline,
  plusOutline,
  xMarkOutline,
} from "../../components/icons";
import { ImportShell, formFields } from "../../components/ImportShell";
import { type Translate, translator } from "../../i18n";
import { type Chrome } from "../../layouts/Panel";
import { Pressable } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { HiddenInput, Input } from "../../tessera/Input";
import { Select } from "../../tessera/Select";
import { Stepper } from "../../tessera/Stepper";
import { Textarea } from "../../tessera/Textarea";

const input =
  "w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary";
const small =
  "min-w-0 flex-1 rounded-lg border border-border bg-bg-secondary px-2 py-1 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary";
const NEW_FIELD = new Set(["personal-field", "session-field"]);
const ENTITIES = new Set(["track", "category"]);

/** Approximates the server's slugify for the live name → slug preview, as Django's
 * `import-recipe.ts` does. */
function slugify(value: string) {
  return value
    .replaceAll("ł", "l")
    .replaceAll("Ł", "L")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-");
}

/** A name with the slug it fills until the slug is typed into, as `[data-slug-scope]` does. */
function NameSlug({
  names,
  initialName,
  initialSlug,
  locked,
  layout,
  t,
}: {
  names: [string, string];
  initialName: string;
  initialSlug: string;
  locked: boolean;
  layout: "stacked" | "inline";
  t: Translate["t"];
}) {
  const [name, setName] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const [edited, setEdited] = useState(locked && initialSlug !== "");
  const onName = (value: string) => {
    setName(value);
    if (!edited) setSlug(slugify(value));
  };
  const onSlug = (value: string) => {
    setSlug(value);
    setEdited(value !== "");
  };
  if (layout === "inline") {
    return (
      <div className="flex items-center gap-2">
        <Input
          bare
          name={names[0]}
          value={name}
          onChange={(event) => onName(event.target.value)}
          aria-label={t("Field name")}
          placeholder={t("Field name")}
          className={small}
        />
        <Input
          bare
          name={names[1]}
          value={slug}
          onChange={(event) => onSlug(event.target.value)}
          aria-label={t("Slug")}
          placeholder={t("Slug")}
          className={small}
        />
      </div>
    );
  }
  return (
    <>
      <div>
        <label
          className="mb-1 block text-xs font-medium text-foreground-secondary"
          htmlFor={names[0]}
        >
          {t("Field name")}
        </label>
        <Input
          bare
          id={names[0]}
          name={names[0]}
          value={name}
          onChange={(event) => onName(event.target.value)}
          placeholder={t("Field name")}
          className={input}
        />
      </div>
      <div>
        <label
          className="mb-1 block text-xs font-medium text-foreground-secondary"
          htmlFor={names[1]}
        >
          {t("Slug")}
        </label>
        <Input
          bare
          id={names[1]}
          name={names[1]}
          value={slug}
          onChange={(event) => onSlug(event.target.value)}
          placeholder={t("Slug")}
          className={input}
        />
      </div>
    </>
  );
}

/** A list of rows that always keeps one, emptied instead of removed. */
function useRows<Row>(initial: Row[], blank: Row) {
  const [rows, setRows] = useState(initial.map((row, key) => ({ key, row })));
  const [next, setNext] = useState(initial.length);
  const add = () => {
    setRows((held) => [...held, { key: next, row: blank }]);
    setNext((key) => key + 1);
  };
  const remove = (key: number) => {
    setRows((held) =>
      held.length > 1 ? held.filter((item) => item.key !== key) : [{ key: next, row: blank }],
    );
    setNext((count) => count + 1);
  };
  return { rows, add, remove };
}

function TimeOption({
  index,
  option,
  times,
  t,
}: {
  index: number;
  option: string;
  times: { day: string; part: string }[];
  t: Translate["t"];
}) {
  const { rows, add, remove } = useRows(times, { day: "", part: "" });
  return (
    <fieldset className="rounded-lg border border-border bg-bg-tertiary p-4">
      <legend className="sr-only">{option}</legend>
      <p className="mb-2 text-xs font-medium text-foreground-secondary" aria-hidden="true">
        {option}
      </p>
      <div className="space-y-2">
        {rows.map(({ key, row }) => (
          <div key={key} className="flex items-center gap-2">
            <HiddenInput name={`timeoption_${index}`} value={option} />
            <div className="min-w-0 flex-1">
              <Input
                type="date"
                name={`timeday_${index}`}
                defaultValue={row.day}
                aria-label={t("Day")}
              />
            </div>
            <div className="min-w-0 flex-1">
              <Select
                name={`timepart_${index}`}
                defaultValue={row.part === "" ? "morning" : row.part}
                aria-label={t("Part of day")}
              >
                <option value="morning">{t("Morning")}</option>
                <option value="afternoon">{t("Afternoon")}</option>
                <option value="evening">{t("Evening")}</option>
                <option value="night">{t("Night")}</option>
              </Select>
            </div>
            <Pressable
              onClick={() => remove(key)}
              className="shrink-0 text-foreground-muted hover:text-foreground"
              aria-label={t("Remove time")}
            >
              <Icon icon={xMarkOutline} className="w-4 h-4" />
            </Pressable>
          </div>
        ))}
      </div>
      <Pressable
        onClick={add}
        className="mt-2 inline-flex items-center text-sm text-primary hover:underline"
      >
        <Icon icon={plusOutline} className="w-4 h-4 mr-1" />
        {t("Add time")}
      </Pressable>
    </fieldset>
  );
}

function Overrides({ row, t }: { row: ImportRecipeRow; t: Translate["t"] }) {
  const { rows, add, remove } = useRows(row.overrides, { raw: "", replacement: "" });
  return (
    <>
      <div className="space-y-2">
        {rows.map(({ key, row: override }) => (
          <div key={key} className="flex items-center gap-2">
            <Input
              bare
              name={`ovraw_${row.index}`}
              defaultValue={override.raw}
              aria-label={t("Raw answer")}
              placeholder={t("Raw answer")}
              className={small}
            />
            <span className="shrink-0 text-foreground-muted" aria-hidden="true">
              →
            </span>
            <Input
              bare
              name={`ovreplacement_${row.index}`}
              defaultValue={override.replacement}
              aria-label={t("Replacement")}
              placeholder={t("Replacement")}
              className={small}
            />
            <Pressable
              onClick={() => remove(key)}
              className="shrink-0 text-foreground-muted hover:text-foreground"
              aria-label={t("Remove override")}
            >
              <Icon icon={xMarkOutline} className="w-4 h-4" />
            </Pressable>
          </div>
        ))}
      </div>
      <Pressable
        onClick={add}
        className="inline-flex items-center text-sm text-primary hover:underline"
      >
        <Icon icon={plusOutline} className="w-4 h-4 mr-1" />
        {t("Add override")}
      </Pressable>
    </>
  );
}

/** Django's `panel/parts/import-recipe-row.html`: one question's mapping editor. */
function RecipeRow({
  row,
  sessionColumns,
  maxHours,
  maxMinutes,
  t,
}: {
  row: ImportRecipeRow;
  sessionColumns: string[];
  maxHours: number;
  maxMinutes: number;
  t: Translate["t"];
}) {
  const [target, setTarget] = useState(row.selected);
  const [fieldType, setFieldType] = useState(row.fieldType);
  const index = row.index;
  const capfirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  return (
    <div className="p-4 sm:p-5">
      <p className="text-sm font-medium text-foreground">{row.question}</p>
      <HiddenInput name={`question_${index}`} value={row.question} />
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label
          className="shrink-0 text-sm text-foreground-muted sm:w-20"
          htmlFor={`target_${index}`}
        >
          {t("Maps to")}
        </label>
        <Select
          bare
          id={`target_${index}`}
          name={`target_${index}`}
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          className={`${input} sm:max-w-xs`}
        >
          <option value="ignore">{t("Don't import")}</option>
          {sessionColumns.map((column) => (
            <option key={column} value={`session.${column}`}>
              {`${t("Proposal")} — ${capfirst(column)}`}
            </option>
          ))}
          <option value="facilitator.display_name">{t("Facilitator — Display name")}</option>
          <option value="session.availability">{t("Available days")}</option>
          <option value="track">{t("Track")}</option>
          <option value="category">{t("Category")}</option>
          <option value="personal-field">{t("New personal field…")}</option>
          <option value="session-field">{t("New session field…")}</option>
        </Select>
      </div>
      {NEW_FIELD.has(target) && (
        <div className="mt-3 max-w-md space-y-3 rounded-lg border border-border bg-bg-tertiary p-4 sm:ml-20">
          <NameSlug
            names={[`newname_${index}`, `newslug_${index}`]}
            initialName={row.fieldName}
            initialSlug={row.fieldSlug}
            locked={row.confirmed}
            layout="stacked"
            t={t}
          />
          <div>
            <label
              className="mb-1 block text-xs font-medium text-foreground-secondary"
              htmlFor={`fieldtype_${index}`}
            >
              {t("Field type")}
            </label>
            <Select
              bare
              id={`fieldtype_${index}`}
              name={`fieldtype_${index}`}
              value={fieldType}
              onChange={(event) => setFieldType(event.target.value)}
              className={input}
            >
              <option value="text">{t("Text")}</option>
              <option value="select">{t("Select")}</option>
              <option value="checkbox">{t("Checkbox")}</option>
            </Select>
          </div>
          <div className={`${fieldType === "text" ? "hidden" : ""} space-y-3`}>
            <Textarea
              bare
              name={`options_${index}`}
              rows={3}
              aria-label={t("One option per line")}
              placeholder={t("One option per line")}
              defaultValue={row.options}
              className={input}
            />
            <label className="flex items-center">
              <Checkbox
                bare
                name={`multiple_${index}`}
                defaultChecked={row.isMultiple}
                className="rounded border-border text-primary focus:ring-primary"
              />
              <span className="ml-2 text-sm text-foreground-secondary">
                {t("Allow multiple selections")}
              </span>
            </label>
            <label className="flex items-center">
              <Checkbox
                bare
                name={`allowcustom_${index}`}
                defaultChecked={row.allowCustom}
                className="rounded border-border text-primary focus:ring-primary"
              />
              <span className="ml-2 text-sm text-foreground-secondary">
                {t("Allow custom values")}
              </span>
            </label>
          </div>
        </div>
      )}
      {target === "session.availability" && (
        <div className="mt-3 max-w-xl space-y-4 sm:ml-20">
          {row.optionTimes.map((group) => (
            <TimeOption
              key={group.option}
              index={index}
              option={group.option}
              times={group.times}
              t={t}
            />
          ))}
        </div>
      )}
      {ENTITIES.has(target) && (
        <div className="mt-3 max-w-xl space-y-3 sm:ml-20">
          {row.optionEntities.map((entity) => (
            <div
              key={entity.option}
              className="rounded-lg border border-border bg-bg-tertiary p-3"
              role="group"
              aria-label={entity.option}
            >
              <p className="mb-2 text-xs font-medium text-foreground-secondary" aria-hidden="true">
                {entity.option}
              </p>
              <HiddenInput name={`entoption_${index}`} value={entity.option} />
              <NameSlug
                names={[`entname_${index}`, `entslug_${index}`]}
                initialName={entity.name}
                initialSlug={entity.slug}
                locked={row.confirmed}
                layout="inline"
                t={t}
              />
            </div>
          ))}
          <div
            className="rounded-lg border border-dashed border-border bg-bg-tertiary p-3"
            role="group"
            aria-label={t("Catch-all for custom answers")}
          >
            <p className="mb-2 text-xs font-medium text-foreground-secondary" aria-hidden="true">
              {t("Catch-all for custom answers")}
            </p>
            <NameSlug
              names={[`entcatchname_${index}`, `entcatchslug_${index}`]}
              initialName={row.catchallName}
              initialSlug={row.catchallSlug}
              locked={row.confirmed}
              layout="inline"
              t={t}
            />
          </div>
        </div>
      )}
      {target === "session.duration" && (
        <div className="mt-3 max-w-xl space-y-3 sm:ml-20">
          <p className="text-xs text-foreground-muted">
            {t(
              "Set how long each source answer means. Answers left at zero are skipped at import time.",
            )}
          </p>
          {row.optionDurations.map((duration) => (
            <fieldset
              key={duration.option}
              className="rounded-lg border border-border bg-bg-tertiary p-3"
            >
              <legend className="mb-2 text-xs font-medium text-foreground-secondary">
                {duration.option}
              </legend>
              <HiddenInput name={`droption_${index}`} value={duration.option} />
              <div className="flex items-center gap-2">
                <label htmlFor={`drhours_${index}`} className="sr-only">
                  {t("Hours")}
                </label>
                <Stepper
                  id={`drhours_${index}`}
                  name={`drhours_${index}`}
                  label={t("Hours")}
                  initial={String(duration.hours)}
                  min={0}
                  max={maxHours}
                  t={t}
                />
                <span className="text-sm text-foreground-muted">{t("h")}</span>
                <label htmlFor={`drminutes_${index}`} className="sr-only">
                  {t("Minutes")}
                </label>
                <Stepper
                  id={`drminutes_${index}`}
                  name={`drminutes_${index}`}
                  label={t("Minutes")}
                  initial={String(duration.minutes)}
                  min={0}
                  max={maxMinutes}
                  t={t}
                />
                <span className="text-sm text-foreground-muted">{t("min")}</span>
              </div>
            </fieldset>
          ))}
        </div>
      )}
      {target !== "ignore" && (
        <div className="mt-3 max-w-xl space-y-2 sm:ml-20">
          <p className="text-xs text-foreground-muted">
            {t(
              "Substitute raw cell answers before mapping or parsing — useful for cleaning up noisy free-text into a value the field accepts, or fixing a typo so it matches the value mapping above.",
            )}
          </p>
          <Overrides row={row} t={t} />
        </div>
      )}
    </div>
  );
}

function Editor({
  row,
  nav,
  base,
  sessionColumns,
  maxHours,
  maxMinutes,
  translate,
}: {
  row: ImportRecipeRow;
  nav: ImportEditNav;
  base: string;
  sessionColumns: string[];
  maxHours: number;
  maxMinutes: number;
  translate: Translate;
}) {
  const { t } = translate;
  const [busy, setBusy] = useState(false);
  const review = `${base}/review/`;
  const go = (edit: number) => router.get(`${review}?edit=${edit}`);
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    router.post(`${base}/do/save-row/`, formFields(event.currentTarget, submitter), {
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const truncate = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}…` : text);
  return (
    <div className="max-w-3xl">
      <Link
        href={`${base}/`}
        className="mb-3 inline-flex items-center text-sm text-foreground-muted hover:text-foreground"
        title={t("Discards any unsaved changes")}
      >
        <Icon icon={arrowUturnLeftOutline} className="w-4 h-4 mr-1" />
        {t("Back to summary")}
      </Link>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Pressable
          disabled={nav.prevIndex === null}
          onClick={() => nav.prevIndex !== null && go(nav.prevIndex)}
          aria-label={t("Previous")}
          title={t("Previous")}
          className="btn btn-secondary inline-flex items-center disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Icon icon={chevronLeftOutline} className="w-4 h-4" />
        </Pressable>
        <Select
          bare
          aria-label={t("Jump to question")}
          value={nav.index}
          onChange={(event) => go(Number(event.target.value))}
          className="min-w-0 flex-1 rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
        >
          {nav.options.map((option) => (
            <option key={option.index} value={option.index}>
              {t("Question %(position)s of %(total)s — %(question)s", {
                position: option.index + 1,
                total: nav.total,
                question: truncate(option.question),
              })}
            </option>
          ))}
        </Select>
        <Pressable
          disabled={nav.nextIndex === null}
          onClick={() => nav.nextIndex !== null && go(nav.nextIndex)}
          aria-label={t("Next")}
          title={t("Next")}
          className="btn btn-secondary inline-flex items-center disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Icon icon={chevronRightOutline} className="w-4 h-4" />
        </Pressable>
        <Pressable
          type="submit"
          form="review-row-form"
          name="stay"
          value="1"
          disabled={busy}
          className="btn btn-secondary inline-flex items-center"
        >
          <Icon icon={checkOutline} className="w-4 h-4 mr-1" />
          {t("Save")}
        </Pressable>
        <Pressable
          type="submit"
          form="review-row-form"
          disabled={busy}
          className="btn btn-primary inline-flex items-center"
        >
          <Icon icon={checkOutline} className="w-4 h-4 mr-1" />
          {nav.nextIndex === null ? t("Save and finish") : t("Save and next")}
        </Pressable>
      </div>
      <form id="review-row-form" method="post" onSubmit={save}>
        <HiddenInput name="index" value={row.index} />
        <div className="card">
          <RecipeRow
            row={row}
            sessionColumns={sessionColumns}
            maxHours={maxHours}
            maxMinutes={maxMinutes}
            t={t}
          />
        </div>
      </form>
    </div>
  );
}

/** Django's `panel/import-review.html`: one question's mapping, with the way to the others. */
export default function ImportReview({
  shell,
  chrome,
  integration,
  editRow,
  editNav,
  sessionColumns,
  maxDurationHours,
  maxDurationMinutes,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: ImportIntegration | null;
  editRow: ImportRecipeRow | null;
  editNav: ImportEditNav | null;
  sessionColumns: string[];
  maxDurationHours: number;
  maxDurationMinutes: number;
}) {
  const translate = translator(shell.locale);
  return (
    <ImportShell shell={shell} chrome={chrome} integration={integration} tab="review">
      {(_, base) =>
        editRow === null || editNav === null ? (
          <div className="card p-8 text-center">
            <p className="text-foreground-muted">
              {translate.t(
                "No source questions found. Check this integration's connection in Settings → Integrations.",
              )}
            </p>
          </div>
        ) : (
          <Editor
            key={`${editRow.index}:${JSON.stringify(editRow)}`}
            row={editRow}
            nav={editNav}
            base={base}
            sessionColumns={sessionColumns}
            maxHours={maxDurationHours}
            maxMinutes={maxDurationMinutes}
            translate={translate}
          />
        )
      }
    </ImportShell>
  );
}
