import { Button as Press } from "@ui-sdk/react/button";
import { NumberInput, NumberInputControl } from "@ui-sdk/react/number-input";
import { Toggle } from "@ui-sdk/react/toggle";
import { useState } from "react";

import type { CategoryPromotionMode as PromotionMode } from "../generated/CategoryPromotionMode";
import type { CategorySessionField as PickerField } from "../generated/CategorySessionField";
import type { SessionFieldRequirement as Requirement } from "../generated/SessionFieldRequirement";

import { Button } from "../tessera/Button";
import { Field } from "../tessera/Field";
import { HiddenInput, Input } from "../tessera/Input";
import { Legend } from "../tessera/Label";
import { ChoiceList, ChoiceOption } from "../tessera/Radio";
import { Icon, type IconData } from "./Icon";
import { chevronDownMini, chevronUpMini, plusMini, plusOutline, xMarkMini } from "./icons";

type T = (msgid: string) => string;

const BADGE = "text-xs px-2 py-1 rounded border";
const BADGE_ON = `${BADGE} border-primary/30 bg-primary/10 text-primary`;
const BADGE_OFF = `${BADGE} border-border bg-bg-tertiary text-foreground-muted`;

/** Django's `format_duration`: `PT2H30M` as "2h 30min". */
export function durationLabel(iso: string): string {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(iso);
  const hours = Number(match?.[1] ?? 0);
  const minutes = Number(match?.[2] ?? 0);
  return [hours ? `${hours}h` : "", minutes ? `${minutes}min` : ""].filter(Boolean).join(" ");
}

/** Django's `build_duration`: minutes carried into hours, nothing for a zero length. */
function buildDuration(hours: number, minutes: number): string {
  const total = hours * 60 + minutes;
  if (!Number.isFinite(total) || total <= 0) return "";
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}`;
}

/** Django's waiting-list card: how a freed seat reaches the next person. */
export function WaitingList({
  t,
  mode,
  minutes,
  error,
}: {
  t: T;
  mode: PromotionMode;
  minutes: number;
  error: string | undefined;
}) {
  const [chosen, setChosen] = useState<PromotionMode>(mode);
  const choices: [PromotionMode, string][] = [
    ["auto", t("Confirm the next person automatically")],
    ["offer_claim", t("Hold the seat until the next person confirms")],
  ];
  return (
    <div className="card">
      <div className="card-body">
        <h3 className="text-lg font-semibold text-foreground mb-2">{t("Waiting-list seats")}</h3>
        <p className="text-sm text-foreground-muted mb-6">
          {t("Choose what happens when a seat becomes available for someone on the waiting list.")}
        </p>
        <div className="space-y-6">
          <fieldset>
            <Legend>{t("When a seat becomes available")}</Legend>
            <ChoiceList>
              {choices.map(([value, label], index) => (
                <ChoiceOption
                  key={value}
                  type="radio"
                  id={`id_promotion_mode_${index}`}
                  name="promotion_mode"
                  value={value}
                  checked={chosen === value}
                  onChange={() => setChosen(value)}
                >
                  {label}
                </ChoiceOption>
              ))}
            </ChoiceList>
          </fieldset>
          <div hidden={chosen !== "offer_claim"}>
            <Field
              name="offer_claim_window_minutes"
              label={t("Time to confirm the seat")}
              help={t("Minutes before an unconfirmed seat goes to the next person.")}
              error={error}
            >
              <Input type="number" min={1} max={10080} defaultValue={String(minutes)} />
            </Field>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One part of a new duration (`cfp-edit.html`'s `#duration-hours`, `#duration-minutes`): a whole
 * number the arrow keys step and a commit clamps to `max`.
 */
function DurationPart({
  id,
  label,
  max,
  initial,
  onValue,
}: {
  id: string;
  label: string;
  max: number;
  initial: number;
  onValue: (value: number) => void;
}) {
  const [value, setValue] = useState<number | null>(initial);
  return (
    <NumberInput
      defaultValue={initial}
      min={0}
      max={max}
      onValueChange={(next) => {
        setValue(next);
        onValue(next ?? 0);
      }}
    >
      <NumberInputControl
        id={id}
        role="spinbutton"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value ?? undefined}
        aria-label={label}
        className="w-16 border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary text-center"
      />
    </NumberInput>
  );
}

/** `duration-item.html`'s ×, which takes one length off the list. */
function RemoveDuration({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Press
      aria-label={label}
      onClick={onRemove}
      className="text-foreground-muted hover:text-danger transition"
    >
      <Icon icon={xMarkMini} className="w-4 h-4" />
    </Press>
  );
}

/** `field-picker.ts`'s up and down arrows on a chosen field. */
function MoveButton({
  icon,
  label,
  disabled,
  onMove,
}: {
  icon: IconData;
  label: string;
  disabled: boolean;
  onMove: () => void;
}) {
  return (
    <Press
      aria-label={label}
      disabled={disabled}
      onClick={onMove}
      className="p-1 text-foreground-muted hover:text-foreground transition disabled:opacity-30"
    >
      <Icon icon={icon} className="w-4 h-4" />
    </Press>
  );
}

const PICK = {
  add: {
    icon: plusMini,
    className: "add-field p-1 text-foreground-muted hover:text-primary transition",
  },
  remove: {
    icon: xMarkMini,
    className: "remove-field p-1 text-foreground-muted hover:text-danger transition",
  },
} as const;

/** `field-picker.ts`'s + on an available field and × on a chosen one. */
function FieldPickButton({
  kind,
  label,
  onPick,
}: {
  kind: keyof typeof PICK;
  label: string;
  onPick: () => void;
}) {
  return (
    <Press aria-label={label} onClick={onPick} className={PICK[kind].className}>
      <Icon icon={PICK[kind].icon} className="w-4 h-4" />
    </Press>
  );
}

/**
 * The select `field-picker.ts` keeps out of sight for each field: what posts its requirement.
 * The visible controls drive it.
 */
function RequirementSelect({
  field,
  value,
  onChoose,
  t,
}: {
  field: PickerField;
  value: Requirement;
  onChoose: (value: Requirement) => void;
  t: T;
}) {
  return (
    /* tessera-lint: native — a hidden carrier no one sees or tabs to; Django's picker posts it as a
       `<select>`, and the specs read and extend its options. */
    <select
      name={`session_field_${field.id}`}
      data-field-select=""
      className="hidden"
      value={value}
      onChange={(event) => onChoose(event.target.value as Requirement)}
    >
      <option value="none">{t("Not included")}</option>
      {field.canBeRequired && <option value="required">{t("Required")}</option>}
      <option value="optional">{t("Optional")}</option>
    </select>
  );
}

/** Django's "Allowed Durations" card: each length posts as a `durations` value. */
export function Durations({ t, initial }: { t: T; initial: string[] }) {
  const [durations, setDurations] = useState(initial);
  const [hours, setHours] = useState(1);
  const [minutes, setMinutes] = useState(0);
  const add = () => {
    const iso = buildDuration(hours, minutes);
    if (iso && !durations.includes(iso)) setDurations([...durations, iso]);
  };
  return (
    <div className="card">
      <div className="card-body">
        <h3 className="text-lg font-semibold text-foreground mb-2">{t("Allowed Durations")}</h3>
        <p className="text-sm text-foreground-muted mb-6">
          {t("Define how long sessions of this category can be.")}
        </p>
        <div className="flex items-center gap-2 mb-4">
          <DurationPart
            id="duration-hours"
            label={t("h")}
            max={24}
            initial={hours}
            onValue={setHours}
          />
          <span className="text-sm text-foreground-muted">{t("h")}</span>
          <DurationPart
            id="duration-minutes"
            label={t("min")}
            max={59}
            initial={minutes}
            onValue={setMinutes}
          />
          <span className="text-sm text-foreground-muted">{t("min")}</span>
          <Button
            id="add-duration-btn"
            type="button"
            size="btn-sm"
            icon={plusOutline}
            onClick={add}
          >
            {t("Add")}
          </Button>
        </div>
        <div id="durations-list" className="space-y-2">
          {durations.length === 0 && (
            <p className="text-sm text-foreground-muted italic">
              {t("No durations configured yet.")}
            </p>
          )}
          {durations.map((iso) => (
            <div
              key={iso}
              data-duration-item=""
              className="flex items-center justify-between py-2 px-3 bg-bg-tertiary rounded-lg"
            >
              <span className="text-sm text-foreground-secondary">{durationLabel(iso)}</span>
              <HiddenInput name="durations" value={iso} />
              <RemoveDuration
                label={`${t("Remove")} ${durationLabel(iso)}`}
                onRemove={() => setDurations(durations.filter((other) => other !== iso))}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Django's `field-picker.ts` for session fields: chosen rows in order with the required
 * toggle, available rows to add. The hidden selects and the order input are what posts. */
export function SessionFieldPicker({
  t,
  fields,
  proposalCount,
  proposalNote,
  fieldsUrl,
}: {
  t: T;
  fields: PickerField[];
  proposalCount: number;
  /** How many proposals the category has, in a sentence; shown when it has any. */
  proposalNote: string;
  fieldsUrl: string;
}) {
  const [asked, setAsked] = useState<Record<number, Requirement>>(() =>
    Object.fromEntries(fields.map((field) => [field.id, field.requirement])),
  );
  const [order, setOrder] = useState<number[]>(() =>
    fields.filter((field) => field.requirement !== "none").map((field) => field.id),
  );
  if (fields.length === 0) {
    return (
      <div className="bg-bg-tertiary rounded-xl border border-border p-6 text-center">
        <p className="text-sm text-foreground-muted mb-2">
          {t("No session fields defined for this event.")}
        </p>
        <a href={fieldsUrl} className="text-sm text-primary hover:text-primary/80">
          {t("Configure session fields")}
        </a>
      </div>
    );
  }
  const byId = new Map(fields.map((field) => [field.id, field]));
  const chosen = order.flatMap((id) => byId.get(id) ?? []);
  const available = fields.filter((field) => !order.includes(field.id));
  const choose = (field: PickerField, value: Requirement) => {
    setAsked({ ...asked, [field.id]: value });
    setOrder(
      value === "none"
        ? order.filter((id) => id !== field.id)
        : order.includes(field.id)
          ? order
          : [...order, field.id],
    );
  };
  const move = (index: number, by: number) => {
    const next = [...order];
    const [id] = next.splice(index, 1);
    next.splice(index + by, 0, id);
    setOrder(next);
  };
  const select = (field: PickerField) => (
    <RequirementSelect
      field={field}
      value={asked[field.id] ?? "none"}
      onChoose={(value) => choose(field, value)}
      t={t}
    />
  );
  const heading = (label: string, count: number, extra: string) => (
    <div className={`flex items-center gap-2 mb-2${extra}`}>
      <span className="text-xs font-semibold text-foreground-muted uppercase tracking-wider">
        {label}
      </span>
      <span className="text-xs text-foreground-muted bg-bg-tertiary rounded-full px-2 py-0.5">
        {count}
      </span>
    </div>
  );
  const row = "flex items-center gap-3 py-2 px-3 bg-bg-tertiary rounded-lg";
  return (
    <div className="card">
      <div className="card-body">
        <h3 className="text-lg font-semibold text-foreground mb-2">{t("Session Fields")}</h3>
        <p className="text-sm text-foreground-muted mb-6">
          {t("Select which session fields hosts must provide.")}
        </p>
        {proposalCount > 0 && <p className="text-sm font-medium mb-1">{proposalNote}</p>}
        {proposalCount > 0 && (
          <p className="text-sm text-foreground-muted mb-6">
            {t(
              "Changes to field requirements will not affect existing proposals. New fields will not be added to them, and removed fields will keep their data.",
            )}
          </p>
        )}
        <HiddenInput name="session_field_order" value={order.join(",")} />
        <div id="session-fields-list" className="space-y-2">
          {heading(t("Chosen"), chosen.length, "")}
          <div className="chosen-list space-y-2 min-h-[2rem]">
            {chosen.length === 0 && (
              <p className="empty-msg text-sm text-foreground-muted italic py-2">
                {t("No fields selected.")}
              </p>
            )}
            {chosen.map((field, index) => {
              const required = asked[field.id] === "required";
              return (
                <div key={field.id} data-field-item="" data-field-id={field.id} className={row}>
                  <span className="text-sm font-medium text-foreground-secondary flex-1">
                    {field.name}
                  </span>
                  {select(field)}
                  <div className="field-controls flex items-center gap-1">
                    {field.canBeRequired ? (
                      <Toggle
                        pressed={required}
                        onPressedChange={() => choose(field, required ? "optional" : "required")}
                        className={`toggle-req ${required ? BADGE_ON : BADGE_OFF} transition`}
                      >
                        {required ? t("Required") : t("Optional")}
                      </Toggle>
                    ) : (
                      <span className={`optional-label ${BADGE_OFF}`}>{t("Optional")}</span>
                    )}
                    <MoveButton
                      icon={chevronUpMini}
                      label={`${t("Move up")}: ${field.name}`}
                      disabled={index === 0}
                      onMove={() => move(index, -1)}
                    />
                    <MoveButton
                      icon={chevronDownMini}
                      label={`${t("Move down")}: ${field.name}`}
                      disabled={index === chosen.length - 1}
                      onMove={() => move(index, 1)}
                    />
                    <FieldPickButton
                      kind="remove"
                      label={`${t("Remove")}: ${field.name}`}
                      onPick={() => choose(field, "none")}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {heading(t("Available"), available.length, " mt-4")}
          <div className="avail-list space-y-2">
            {available.map((field) => (
              <div key={field.id} data-field-item="" data-field-id={field.id} className={row}>
                <span className="text-sm font-medium text-foreground-secondary flex-1">
                  {field.name}
                </span>
                {select(field)}
                <div className="field-controls flex items-center gap-1">
                  <FieldPickButton
                    kind="add"
                    label={`${t("Add")}: ${field.name}`}
                    onPick={() => choose(field, field.canBeRequired ? "required" : "optional")}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
