import { Link, router } from "@inertiajs/react";
import { useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ListColumn } from "../../generated/ListColumn";
import type { Named } from "../../generated/Named";
import type { Pages } from "../../generated/Pages";
import type { ProposalFieldFilter } from "../../generated/ProposalFieldFilter";
import type { ProposalFilters as Filters } from "../../generated/ProposalFilters";
import type { ProposalListItem as Proposal } from "../../generated/ProposalListItem";
import type { TrackOption } from "../../generated/TrackOption";
import type { ShellProps } from "../../layouts/Shell";

import { clockOutline, plusOutline } from "../../components/icons";
import { Pagination } from "../../components/Pagination";
import { SortTh } from "../../components/SortTh";
import { StatusBadge } from "../../components/StatusBadge";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { Button, Pressable } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
import { Table } from "../../tessera/Table";

type Props = {
  shell: ShellProps;
  chrome: Chrome;
  proposals: Proposal[];
  deleted: Proposal[];
  hasProposals: boolean;
  statusFiltered: boolean;
  filters: Filters;
  statuses: Choice[];
  categories: Named[];
  tracks: TrackOption[];
  sessionFields: ProposalFieldFilter[];
  columns: ListColumn[];
  pages: Pages;
  fullPath: string;
};

/** Django's `column_values`: a built-in column's text, or the answer to a `field_<pk>` column. */
function cellText(proposal: Proposal, key: string): string {
  switch (key) {
    case "title":
      return proposal.title;
    case "host":
      return proposal.host;
    case "category":
      return proposal.category;
    case "status":
    case "created":
      return "";
    default:
      return proposal.cells[key] ?? "";
  }
}

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";
const field = "w-full px-3 py-2 border border-border rounded-lg text-sm truncate bg-bg-secondary";
const label = "block text-xs font-medium text-foreground-muted mb-1 truncate";

export function proposalTabs(t: (msgid: string) => string, base: string, search = "") {
  return [
    { key: "list", href: `${base}/`, label: t("List"), active: true },
    {
      key: "columns",
      href: `${base}/columns/`,
      label: t("Columns"),
      active: false,
    },
    {
      key: "export",
      href: `${base}/export/${search}`,
      label: t("Export"),
      active: false,
    },
  ];
}

/**
 * The query a filter change navigates to. A bare proposals URL means the pending backlog
 * and the organizer's own track, so status and track always ride along, empty or not.
 */
function query(filters: Filters, fields: Record<string, string>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== "") params.set(name, value);
  }
  params.set("track", filters.track);
  if (filters.search !== "") {
    params.set("search", filters.search);
  }
  if (filters.category !== "") {
    params.set("category", filters.category);
  }
  params.set("status", filters.status);
  if (filters.sort !== "") {
    params.set("sort", filters.sort);
  }
  return params.toString();
}

export default function Proposals(props: Props) {
  const { shell, chrome, proposals, deleted, filters } = props;
  const translate = translator(shell.locale);
  const { t } = translate;
  const base = `/panel/event/${chrome.event.slug}/proposals`;
  const [selected, setSelected] = useState<number[]>([]);
  /** Django's `_proposal_cell.html`: a badge, a date, or the column's text. */
  const cellContent = (proposal: Proposal, key: string) => {
    if (key === "status") {
      return <StatusBadge t={t} status={proposal.status} isScheduled={proposal.isScheduled} />;
    }
    return key === "created" ? proposal.created : cellText(proposal, key);
  };
  const [busy, setBusy] = useState(false);
  const toggle = (id: number, on: boolean) =>
    setSelected((current) => (on ? [...current, id] : current.filter((other) => other !== id)));
  // NOTE: Django's `bulk-status.ts` form, sent as one request whatever the selection.
  const bulk = (action: string) =>
    router.post(
      `${base}/do/bulk-status`,
      { action, proposal_ids: selected, next: props.fullPath },
      {
        preserveScroll: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
        onSuccess: () => setSelected([]),
      },
    );
  const bulkButtons: [string, string, "primary" | "secondary" | "danger"][] = [
    ["accept", t("Accept"), "primary"],
    ["hold", t("Hold"), "secondary"],
    ["pending", t("Move to pending"), "secondary"],
    ["reject", t("Reject"), "danger"],
  ];
  const shownFields = Object.fromEntries(
    props.sessionFields.map((sessionField) => [`field_${sessionField.id}`, sessionField.value]),
  );
  const visit = (changed: Partial<Filters>, fields: Record<string, string> = shownFields) =>
    router.visit(`${base}/?${query({ ...filters, ...changed }, fields)}`, {
      preserveScroll: true,
      preserveState: false,
    });
  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const value = (name: string) => String(data.get(name) ?? "");
    visit(
      {
        search: value("search").trim(),
        category: value("category"),
        status: value("status"),
      },
      Object.fromEntries(Object.keys(shownFields).map((name) => [name, value(name)])),
    );
  };

  const create = (
    <Button href={`${base}/create/`} visit icon={plusOutline}>
      {t("New Proposal")}
    </Button>
  );
  const actions = (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      {create}
      <Button href={`${base}/log/`} visit variant="secondary" icon={clockOutline}>
        {t("Activity Log")}
      </Button>
      {props.tracks.length > 0 && (
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <Label
            bare
            htmlFor="track-scope"
            className="text-xs text-foreground-muted whitespace-nowrap hidden sm:inline"
          >
            {t("Track")}
          </Label>
          <Select
            bare
            id="track-scope"
            name="track"
            value={filters.track}
            onChange={(event) => visit({ track: event.target.value })}
            className="min-w-0 max-w-full sm:max-w-xs px-3 py-1.5 border border-border rounded-lg text-sm bg-bg-secondary text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option value="">{t("All tracks")}</option>
            <option value="multi">{t("Multiple tracks")}</option>
            {props.tracks.map((track) => (
              <option
                key={track.id}
                value={String(track.id)}
                className={track.managed ? "font-semibold" : undefined}
              >
                {track.managed ? `★ ${track.name}` : track.name}
              </option>
            ))}
          </Select>
        </div>
      )}
    </div>
  );

  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="proposals"
      title={t("Proposals")}
      subtitle={`${chrome.event.name} · ${t("Submitted Proposals")}`}
      actions={actions}
    >
      <TabShell tabs={proposalTabs(t, base, new URL(props.fullPath, "http://x").search)}>
        <div className="card p-4 mb-6">
          <form
            className="flex flex-wrap gap-4 items-end"
            onSubmit={(event) => {
              event.preventDefault();
              submit(event.currentTarget);
            }}
            onChange={(event) => {
              if ((event.target as HTMLElement).tagName === "SELECT") {
                submit(event.currentTarget);
              }
            }}
          >
            <div className="w-full sm:w-48 min-w-0">
              <Label bare htmlFor="filter-search" className={label}>
                {t("Search")}
              </Label>
              <Input
                bare
                id="filter-search"
                name="search"
                defaultValue={filters.search}
                placeholder={t("Search by title, facilitator or field values")}
                className={field}
              />
            </div>
            {props.categories.length > 0 && (
              <div className="w-full sm:w-48 min-w-0">
                <Label bare htmlFor="filter-category" className={label}>
                  {t("Category")}
                </Label>
                <Select
                  bare
                  id="filter-category"
                  name="category"
                  defaultValue={filters.category}
                  className={field}
                >
                  <option value="">{t("All categories")}</option>
                  {props.categories.map((category) => (
                    <option key={category.id} value={String(category.id)}>
                      {category.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className="w-full sm:w-48 min-w-0">
              <Label bare htmlFor="filter-status" className={label}>
                {t("Status")}
              </Label>
              <Select
                bare
                id="filter-status"
                name="status"
                defaultValue={filters.status}
                className={field}
              >
                <option value="all">{t("All statuses")}</option>
                <optgroup label={t("Not on the timetable")}>
                  {props.statuses
                    .filter((status) => status.value !== "scheduled")
                    .map((status) => (
                      <option key={status.value} value={status.value}>
                        {status.label}
                      </option>
                    ))}
                </optgroup>
                <optgroup label={t("On the timetable")}>
                  {props.statuses
                    .filter((status) => status.value === "scheduled")
                    .map((status) => (
                      <option key={status.value} value={status.value}>
                        {status.label}
                      </option>
                    ))}
                </optgroup>
              </Select>
            </div>
            {props.sessionFields.map((sessionField) => (
              <div key={sessionField.id} className="w-full sm:w-48 min-w-0">
                <Label
                  bare
                  htmlFor={`filter-field-${sessionField.id}`}
                  title={sessionField.name}
                  className={label}
                >
                  {sessionField.name}
                </Label>
                {/* NOTE: only select fields are filterable, so every field here is one. */}
                <Select
                  bare
                  id={`filter-field-${sessionField.id}`}
                  name={`field_${sessionField.id}`}
                  defaultValue={sessionField.value}
                  className={field}
                >
                  <option value="">—</option>
                  {sessionField.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <Pressable type="submit" className="sr-only">
                {t("Filter")}
              </Pressable>
              <Link
                href={`${base}/?status=all`}
                className="px-4 py-2 text-foreground-muted hover:text-foreground-secondary text-sm"
              >
                {t("Clear")}
              </Link>
            </div>
          </form>
        </div>
        {proposals.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="text-sm text-foreground-muted mr-1">
              {t("Selected:")} <span>{selected.length}</span>
            </span>
            <span className="text-sm text-foreground-muted">{t("Set status:")}</span>
            {bulkButtons.map(([action, label, variant]) => (
              <Button
                key={action}
                type="button"
                variant={variant}
                size="btn"
                className="text-sm"
                disabled={selected.length === 0 || busy}
                onClick={() => bulk(action)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        {proposals.length > 0 ? (
          <Table>
            <thead className="bg-bg-tertiary">
              <tr>
                <th scope="col" className="px-6 py-3 w-12">
                  <Checkbox
                    aria-label={t("Select all proposals")}
                    checked={selected.length === proposals.length}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked ? proposals.map((proposal) => proposal.id) : [],
                      )
                    }
                  />
                </th>
                {props.columns.map((column) => (
                  <SortTh
                    key={column.key}
                    column={column.key}
                    label={column.label}
                    sort={filters.sort}
                    path={props.fullPath}
                  />
                ))}
              </tr>
            </thead>
            <tbody className="bg-bg-secondary divide-y divide-border">
              {proposals.map((proposal) => (
                <tr key={proposal.id} className="hover:bg-bg-tertiary">
                  <td className="px-6 py-4">
                    <Checkbox
                      aria-label={t("Select %(title)s", {
                        title: proposal.title,
                      })}
                      checked={selected.includes(proposal.id)}
                      onChange={(event) => toggle(proposal.id, event.target.checked)}
                    />
                  </td>
                  {props.columns.map((column, index) => (
                    // The first column carries the link, whichever column the organizer put there.
                    <td
                      key={column.key}
                      className={`px-6 py-4 max-w-xs truncate text-sm ${index === 0 ? "font-medium text-foreground" : "text-foreground-muted"}`}
                      title={cellText(proposal, column.key) || undefined}
                    >
                      {index === 0 ? (
                        <Link
                          href={`${base}/${proposal.id}/?next=${encodeURIComponent(props.fullPath)}`}
                          aria-label={proposal.title}
                          className="text-primary hover:text-primary/80"
                        >
                          {cellContent(proposal, column.key)}
                        </Link>
                      ) : (
                        cellContent(proposal, column.key)
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
        {proposals.length > 0 ? (
          <Pagination pages={props.pages} path={props.fullPath} translate={translate} />
        ) : (
          <div className="card p-8 text-center">
            {props.hasProposals ? (
              <>
                <p className="text-foreground-muted mb-4">
                  {t("No proposals match the current filters.")}
                </p>
                {props.statusFiltered && (
                  <Button
                    href={`${base}/?${query({ ...filters, status: "all" }, shownFields)}`}
                    visit
                    variant="secondary"
                  >
                    {t("Show all statuses")}
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-foreground-muted mb-4">{t("No proposals submitted yet.")}</p>
                {create}
              </>
            )}
          </div>
        )}
        {deleted.length > 0 && (
          <>
            <h2
              id="deleted-proposals"
              className="mt-8 mb-3 text-sm font-semibold text-foreground-muted uppercase tracking-wider"
            >
              {t("Recently deleted")}
            </h2>
            <Table>
              <thead className="bg-bg-tertiary">
                <tr>
                  <th scope="col" className={th}>
                    {t("Title")}
                  </th>
                  <th scope="col" className={th}>
                    {t("Presenter name")}
                  </th>
                  <th scope="col" className={th}>
                    {t("Status")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="bg-bg-secondary divide-y divide-border">
                {deleted.map((proposal) => (
                  <tr key={proposal.id}>
                    <td className="px-6 py-4 text-sm font-medium text-foreground max-w-xs truncate">
                      {proposal.title}
                    </td>
                    <td
                      className="px-6 py-4 max-w-xs truncate text-sm text-foreground-muted"
                      title={proposal.host}
                    >
                      {proposal.host}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <StatusBadge
                        t={t}
                        status={proposal.status}
                        isScheduled={proposal.isScheduled}
                      />
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-right">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          router.post(
                            `${base}/${proposal.id}/do/restore`,
                            { next: props.fullPath },
                            { preserveScroll: true },
                          )
                        }
                      >
                        {t("Restore")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </TabShell>
    </PanelLayout>
  );
}
