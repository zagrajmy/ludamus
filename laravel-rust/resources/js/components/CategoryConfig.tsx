import { useState } from "react";

import type { CategoryPromotionMode as PromotionMode } from "../generated/CategoryPromotionMode";
import type { CategorySessionField as PickerField } from "../generated/CategorySessionField";
import type { SessionFieldRequirement as Requirement } from "../generated/SessionFieldRequirement";

import { Icon } from "./Icon";
import { chevronDownMini, chevronUpMini, plusMini, plusOutline, xMarkMini } from "./icons";

type T = (msgid: string) => string;

const BADGE = "text-xs px-2 py-1 rounded border";
const BADGE_ON = `${BADGE} border-primary/30 bg-primary/10 text-primary`;
const BADGE_OFF = `${BADGE} border-border bg-bg-tertiary text-foreground-muted`;
const MOVE = "p-1 text-foreground-muted hover:text-foreground transition disabled:opacity-30";
const STEPPER =
  "w-16 border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary text-center";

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
            <legend className="block text-sm font-medium text-foreground-secondary mb-2">
              {t("When a seat becomes available")}
            </legend>
            <div className="space-y-2">
              {choices.map(([value, label]) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="promotion_mode"
                    value={value}
                    checked={chosen === value}
                    onChange={() => setChosen(value)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div hidden={chosen !== "offer_claim"}>
            <label
              htmlFor="id_offer_claim_window_minutes"
              className="block text-sm font-medium text-foreground-secondary mb-1"
            >
              {t("Time to confirm the seat")}
            </label>
            <input
              type="number"
              name="offer_claim_window_minutes"
              id="id_offer_claim_window_minutes"
              min={1}
              max={10080}
              defaultValue={minutes}
              aria-invalid={error !== undefined}
              aria-describedby="id_offer_claim_window_minutes_help"
              className="w-40 border border-border aria-invalid:border-danger rounded-lg px-4 py-2"
            />
            <p
              id="id_offer_claim_window_minutes_help"
              className="mt-1 text-sm text-foreground-muted"
            >
              {t("Minutes before an unconfirmed seat goes to the next person.")}
            </p>
            {error !== undefined && <p className="mt-1 text-sm text-danger">{error}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Django's "Allowed Durations" card: each length posts as a `durations` value. */
export function Durations({ t, initial }: { t: T; initial: string[] }) {
  const [durations, setDurations] = useState(initial);
  const [hours, setHours] = useState("1");
  const [minutes, setMinutes] = useState("0");
  const add = () => {
    const iso = buildDuration(Number(hours || 0), Number(minutes || 0));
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
          <input
            type="number"
            id="duration-hours"
            min={0}
            max={24}
            value={hours}
            onChange={(event) => setHours(event.target.value)}
            aria-label={t("h")}
            className={STEPPER}
          />
          <span className="text-sm text-foreground-muted">{t("h")}</span>
          <input
            type="number"
            id="duration-minutes"
            min={0}
            max={59}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            aria-label={t("min")}
            className={STEPPER}
          />
          <span className="text-sm text-foreground-muted">{t("min")}</span>
          <button
            type="button"
            id="add-duration-btn"
            onClick={add}
            className="btn btn-primary text-sm flex items-center"
          >
            <Icon icon={plusOutline} className="w-4 h-4 mr-1" />
            {t("Add")}
          </button>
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
              <input type="hidden" name="durations" value={iso} />
              <button
                type="button"
                aria-label={`${t("Remove")} ${durationLabel(iso)}`}
                onClick={() => setDurations(durations.filter((other) => other !== iso))}
                className="text-foreground-muted hover:text-danger transition"
              >
                <Icon icon={xMarkMini} className="w-4 h-4" />
              </button>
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
    <select
      name={`session_field_${field.id}`}
      data-field-select=""
      className="hidden"
      value={asked[field.id] ?? "none"}
      onChange={(event) => choose(field, event.target.value as Requirement)}
    >
      <option value="none">{t("Not included")}</option>
      {field.canBeRequired && <option value="required">{t("Required")}</option>}
      <option value="optional">{t("Optional")}</option>
    </select>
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
        <input type="hidden" name="session_field_order" value={order.join(",")} />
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
                      <button
                        type="button"
                        aria-pressed={required}
                        onClick={() => choose(field, required ? "optional" : "required")}
                        className={`toggle-req ${required ? BADGE_ON : BADGE_OFF} transition`}
                      >
                        {required ? t("Required") : t("Optional")}
                      </button>
                    ) : (
                      <span className={`optional-label ${BADGE_OFF}`}>{t("Optional")}</span>
                    )}
                    <button
                      type="button"
                      aria-label={`${t("Move up")}: ${field.name}`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      className={MOVE}
                    >
                      <Icon icon={chevronUpMini} className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`${t("Move down")}: ${field.name}`}
                      disabled={index === chosen.length - 1}
                      onClick={() => move(index, 1)}
                      className={MOVE}
                    >
                      <Icon icon={chevronDownMini} className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`${t("Remove")}: ${field.name}`}
                      onClick={() => choose(field, "none")}
                      className="remove-field p-1 text-foreground-muted hover:text-danger transition"
                    >
                      <Icon icon={xMarkMini} className="w-4 h-4" />
                    </button>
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
                  <button
                    type="button"
                    aria-label={`${t("Add")}: ${field.name}`}
                    onClick={() => choose(field, field.canBeRequired ? "required" : "optional")}
                    className="add-field p-1 text-foreground-muted hover:text-primary transition"
                  >
                    <Icon icon={plusMini} className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
