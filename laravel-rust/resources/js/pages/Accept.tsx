import { Link, router, usePage } from "@inertiajs/react";
import { type ReactNode, useState } from "react";

import type { AcceptProposal as Proposal } from "../generated/AcceptProposal";
import type { AcceptSpace as Space } from "../generated/AcceptSpace";

import { Avatar } from "../components/Avatar";
import { FieldAnswers } from "../components/FieldAnswers";
import { Icon } from "../components/Icon";
import {
  arrowLeftOutline,
  calendarDaysMini,
  calendarDaysOutline,
  mapPinOutline,
} from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";

type Props = {
  shell: ShellProps;
  proposal: Proposal;
  eventUrl: string;
  action: string;
  blocked: boolean;
  asksSpace: boolean;
  spaceRequired: boolean;
  spaces: Space[];
  start: string;
  hint: string;
  durationMinutes: number;
  busy: Record<string, [string, string][]>;
};

/** The wall clock `minutes` later, read as UTC so the browser's own offset never enters. */
function addMinutes(wallClock: string, minutes: number): string {
  const at = new Date(`${wallClock}:00Z`);
  at.setUTCMinutes(at.getUTCMinutes() + minutes);
  return at.toISOString().slice(0, 16);
}

function Tile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="bg-warm-100 dark:bg-neutral-800 rounded-xl p-4">
      <div className="text-sm mb-1 text-foreground-muted">{label}</div>
      <div className="font-medium text-foreground">{value}</div>
    </div>
  );
}

function groups(spaces: Space[], ungrouped: string) {
  const grouped = new Map<string, Space[]>();
  for (const space of spaces) {
    const key = space.group || ungrouped;
    grouped.set(key, [...(grouped.get(key) ?? []), space]);
  }
  return [...grouped.entries()];
}

/** Django's `event/accept_proposal.html` with `accept-placement.ts`. */
export default function Accept(props: Props) {
  const { shell, proposal } = props;
  const { t, tc } = translator(shell.locale);
  const errors = usePage().props.errors as Record<string, string | undefined>;
  const [start, setStart] = useState(props.start);
  const sole = props.spaceRequired && props.spaces.length === 1 ? props.spaces[0] : undefined;
  const [space, setSpace] = useState(sole ? String(sole.id) : "");
  const from = start.slice(0, 16);
  const to = from === "" ? "" : addMinutes(from, props.durationMinutes);
  const taken = (id: number) =>
    from !== "" &&
    (props.busy[String(id)] ?? []).some(([busyFrom, busyTo]) => busyFrom < to && busyTo > from);
  const submit = () =>
    router.post(props.action, { space, start_time: start }, { preserveScroll: true });

  return (
    <Shell
      shell={shell}
      header={<h1 className={HEADER_TITLE}>{t("Accept Proposal")}</h1>}
      description={t("Review the proposal, then add it to the agenda.")}
    >
      <div className="max-w-5xl mx-auto w-full grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        <div className="card">
          {proposal.coverUrl !== null && (
            <div className="p-1">
              <img
                src={proposal.coverUrl}
                alt=""
                width={960}
                height={540}
                data-session-cover=""
                className="aspect-video w-full rounded-xl object-cover"
              />
            </div>
          )}
          <div className="card-body">
            <h2 className="text-xl font-semibold text-foreground mb-4">{proposal.title}</h2>
            <div className="flex items-center gap-3 mb-6 flex-wrap">
              <span className="shrink-0">
                <Avatar name={proposal.host} url={proposal.hostAvatar} size="size-9" />
              </span>
              <div className="flex flex-1 items-center gap-x-3 gap-y-0.5 flex-wrap min-w-0">
                <div className="font-medium text-foreground">{proposal.host}</div>
                {proposal.contactEmail !== "" && (
                  <a
                    href={`mailto:${proposal.contactEmail}`}
                    className="text-sm text-primary hover:underline truncate"
                  >
                    {proposal.contactEmail}
                  </a>
                )}
              </div>
            </div>
            {proposal.description !== "" && (
              <div className="mb-6">
                <h3 className="font-semibold mb-2 text-foreground-secondary">
                  {t("About this session")}
                </h3>
                <div
                  className="prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground prose-p:leading-5 prose-li:leading-5"
                  // NOTE: the server renders and sanitizes the markdown, as Django's filter does.
                  dangerouslySetInnerHTML={{ __html: proposal.description }}
                />
              </div>
            )}
            {proposal.fields.length > 0 && (
              <div className="mb-6">
                <FieldAnswers answers={proposal.fields} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              {proposal.seats > 0 && <Tile label={t("Seats")} value={proposal.seats} />}
              {proposal.length !== "" && <Tile label={t("Length")} value={proposal.length} />}
              {proposal.minAge > 0 && (
                <Tile
                  label={t("Minimum Age")}
                  value={t("%(age)s+ years", { age: proposal.minAge })}
                />
              )}
              <Tile label={t("Submitted")} value={proposal.submitted} />
            </div>
            {proposal.offers.length > 0 && (
              <div className="mt-6">
                <h4 className="text-sm font-semibold mb-1 text-foreground-secondary">
                  <Icon icon={calendarDaysMini} className="w-4 h-4 inline mr-1" />
                  {t("When the facilitator could host")}
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {proposal.offers.map((offer) => (
                    <span
                      key={offer}
                      className="inline-flex items-center gap-1 rounded-2xl font-medium px-2.5 py-1 text-sm bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300"
                    >
                      {offer}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="card lg:sticky lg:top-20">
          <div className="card-body">
            <h3 className="text-base font-semibold text-foreground mb-5">{t("Schedule it")}</h3>
            {props.blocked ? (
              <p className="text-sm text-foreground-muted">
                {t(
                  "This event has no spaces yet, so nothing can go on the agenda. Add a space, then come back to accept this proposal.",
                )}
              </p>
            ) : (
              <form
                id="accept-proposal-form"
                className="space-y-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  submit();
                }}
              >
                {sole !== undefined && (
                  <dl>
                    <div className="flex gap-3">
                      <span className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-bg-tertiary text-foreground-secondary">
                        <Icon icon={mapPinOutline} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <dt className="text-xs font-medium uppercase tracking-wide text-foreground-muted">
                          {t("Space")}
                        </dt>
                        <dd className="mt-0.5 text-sm text-foreground-secondary">{sole.name}</dd>
                      </div>
                    </div>
                  </dl>
                )}
                {props.asksSpace && sole === undefined && (
                  <div className="flex flex-col gap-y-0.5">
                    <label
                      htmlFor="id_space"
                      className="block text-sm font-medium text-foreground-secondary"
                    >
                      {t("Space")}
                    </label>
                    <select
                      id="id_space"
                      name="space"
                      value={space}
                      onChange={(event) => setSpace(event.target.value)}
                      required={props.spaceRequired}
                      aria-invalid={errors.space ? true : undefined}
                      aria-describedby="id_space_helptext"
                      className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground"
                    >
                      <option value="">
                        {props.spaceRequired ? t("Select a space...") : t("No space")}
                      </option>
                      {groups(props.spaces, t("Ungrouped")).map(([group, members]) => (
                        <optgroup key={group} label={group}>
                          {members.map((option) => (
                            <option key={option.id} value={String(option.id)}>
                              {taken(option.id)
                                ? `${option.name} · ${tc("placement option", "taken")}`
                                : option.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <p id="id_space_helptext" className="mt-1 text-xs text-foreground-muted">
                      {t("Select the space where this session will take place")}
                    </p>
                    {errors.space && <p className="mt-1 text-sm text-danger">{errors.space}</p>}
                  </div>
                )}
                <div className="flex flex-col gap-y-0.5">
                  <label
                    htmlFor="id_start_time"
                    className="block text-sm font-medium text-foreground-secondary"
                  >
                    {t("Starts at")}
                  </label>
                  <input
                    type="datetime-local"
                    id="id_start_time"
                    name="start_time"
                    value={start}
                    onChange={(event) => setStart(event.target.value)}
                    required
                    aria-invalid={errors.start_time ? true : undefined}
                    aria-describedby="id_start_time_helptext"
                    className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground"
                  />
                  <p id="id_start_time_helptext" className="mt-1 text-xs text-foreground-muted">
                    {props.hint}
                  </p>
                  {errors.start_time && (
                    <p className="mt-1 text-sm text-danger">{errors.start_time}</p>
                  )}
                </div>
              </form>
            )}
            <div className="[&_.btn]:w-full space-y-3 pt-5">
              {props.blocked ? (
                <Link
                  href={`/panel${props.eventUrl}venues/create/`}
                  className="btn btn-primary px-4 py-2 text-sm"
                >
                  <Icon icon={mapPinOutline} className="w-4 h-4" />
                  <span className="btn-label">{t("Add a space")}</span>
                </Link>
              ) : (
                <button
                  type="submit"
                  form="accept-proposal-form"
                  className="btn btn-primary px-4 py-2 text-sm"
                >
                  <Icon icon={calendarDaysOutline} className="w-4 h-4" />
                  <span className="btn-label">{t("Accept and add to agenda")}</span>
                </button>
              )}
              <div className="flex items-center gap-3 text-xs text-foreground-muted">
                <hr className="flex-1" />
                <span>{t("or")}</span>
                <hr className="flex-1" />
              </div>
              <Link href={props.eventUrl} className="btn btn-secondary px-4 py-2 text-sm">
                <Icon icon={arrowLeftOutline} className="w-4 h-4" />
                <span className="btn-label">{t("Back to event")}</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </Shell>
  );
}
