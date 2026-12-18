import { Link, router } from "@inertiajs/react";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { Facilitator } from "../../generated/Facilitator";
import type { FacilitatorFilters } from "../../generated/FacilitatorFilters";
import type { GuildMark } from "../../generated/GuildMark";
import type { ListColumn } from "../../generated/ListColumn";
import type { ShellProps } from "../../layouts/Shell";

import { GuildAttach, GuildMarkImage } from "../../components/GuildAttach";
import { Icon } from "../../components/Icon";
import {
  exclamationTriangleOutline,
  pencilSquareOutline,
  plusOutline,
  trashOutline,
  userPlusOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";

export type { Choice };

type Props = {
  shell: ShellProps;
  chrome: Chrome;
  tab: "list" | "bin";
  facilitators: Facilitator[];
  filters: FacilitatorFilters;
  filtersActive: boolean;
  accreditationTypes: Choice[];
  columns: ListColumn[];
  guildOptions: GuildMark[];
};

/** A built-in column's cell; a field column the list does not read yet shows a dash. */
function cell(facilitator: Facilitator, key: string) {
  switch (key) {
    case "linked":
      return facilitator.linked;
    case "sessions":
      return facilitator.sessions;
    case "accreditation":
      return facilitator.accreditation;
    case "organizer":
      return facilitator.organizer ?? "—";
    default:
      return "—";
  }
}

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";

export function facilitatorTabs(
  t: (msgid: string) => string,
  base: string,
  active: "list" | "merge" | "bin",
  search = "",
) {
  return [
    {
      key: "list",
      href: `${base}/`,
      label: t("List"),
      active: active === "list",
    },
    {
      key: "merge",
      href: `${base}/merge/`,
      label: t("Merge"),
      active: active === "merge",
    },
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
    {
      key: "bin",
      href: `${base}/bin/`,
      label: t("Bin"),
      active: active === "bin",
    },
  ];
}

/** The list's filters as a query string, so the Export tab leaves with them. */
function listSearch(filters: Props["filters"]) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters ?? {})) {
    if (value) params.set(name, value);
  }
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
}

function Filters({ props, base }: { props: Props; base: string }) {
  const { t } = translator(props.shell.locale);
  const apply = (form: HTMLFormElement) => {
    const data = Object.fromEntries(
      [...new FormData(form).entries()]
        .filter(([, value]) => value !== "")
        .map(([key, value]) => [key, String(value)]),
    );
    router.get(`${base}/`, data, {
      preserveState: true,
      preserveScroll: true,
      replace: true,
    });
  };
  return (
    <div className="card p-4 mb-6">
      <form
        className="flex flex-wrap gap-4 items-end"
        onSubmit={(event) => {
          event.preventDefault();
          apply(event.currentTarget);
        }}
        onChange={(event) => apply(event.currentTarget)}
      >
        <div className="w-full sm:w-64 min-w-0">
          <label
            htmlFor="filter-search"
            className="block text-sm font-medium text-foreground-secondary mb-1"
          >
            {t("Search")}
          </label>
          <input
            id="filter-search"
            name="search"
            type="text"
            defaultValue={props.filters.search ?? ""}
            placeholder={t("Name, linked user or field values")}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-bg-secondary"
          />
        </div>
        <div className="w-full sm:w-48 min-w-0">
          <label
            htmlFor="filter-accreditation"
            className="block text-sm font-medium text-foreground-secondary mb-1"
          >
            {t("Accreditation")}
          </label>
          <select
            id="filter-accreditation"
            name="accreditation"
            defaultValue={props.filters.accreditation ?? ""}
            className="w-full truncate border border-border rounded-lg px-3 py-2 text-sm bg-bg-secondary"
          >
            <option value="">{t("All accreditations")}</option>
            {props.accreditationTypes.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </div>
        <div className="w-full sm:w-48 min-w-0">
          <label
            htmlFor="filter-organizer"
            className="block text-sm font-medium text-foreground-secondary mb-1"
          >
            {t("Organizer")}
          </label>
          <select
            id="filter-organizer"
            name="organizer"
            defaultValue={props.filters.organizer ?? ""}
            className="w-full truncate border border-border rounded-lg px-3 py-2 text-sm bg-bg-secondary"
          >
            <option value="">{t("All organizers")}</option>
            <option value="mine">{t("Mine")}</option>
            <option value="unassigned">{t("Nobody")}</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button type="submit" className="sr-only">
            {t("Filter")}
          </button>
          <Link href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
            {t("Clear")}
          </Link>
        </div>
      </form>
    </div>
  );
}

export default function Facilitators(props: Props) {
  const { shell, chrome, tab, facilitators, filtersActive } = props;
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/facilitators`;
  const here = `${shell.path}`;
  const [pending, setPending] = useState<Facilitator | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = (slug: string, on: boolean) =>
    setSelected((current) => (on ? [...current, slug] : current.filter((other) => other !== slug)));
  const bulk = (action: "restore" | "delete" | "mark-guest") =>
    router.post(
      `${base}/do/bulk-action`,
      { action, facilitator_slugs: selected, next: here },
      { preserveScroll: true, onSuccess: () => setSelected([]) },
    );
  // NOTE: Django's bulk form posts `merge` only to be sent on to the merge page's basket.
  const mergeSelected = () =>
    router.visit(
      `${base}/merge/?${selected.map((slug) => `facilitator_slugs=${encodeURIComponent(slug)}`).join("&")}`,
    );
  const post = (facilitator: Facilitator, action: string) =>
    router.post(
      `${base}/${facilitator.slug}/do/${action}`,
      { next: here },
      { preserveScroll: true },
    );
  const isBin = tab === "bin";
  const shownColumns = props.columns;
  const guildCell = (facilitator: Facilitator) =>
    facilitator.guild ? (
      <span className="inline-flex items-center gap-1.5">
        <GuildMarkImage guild={facilitator.guild} size="size-5" t={t} />
        {facilitator.guild.name}
      </span>
    ) : (
      <>
        — {/* Lit on row hover, keyboard focus, or while the menu is open. */}
        <span className="inline-block align-middle opacity-0 transition group-hover/row:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
          <GuildAttach
            action={`${base}/${facilitator.slug}/do/assign-guild`}
            name={facilitator.displayName}
            options={props.guildOptions}
            t={t}
          />
        </span>
      </>
    );
  const nameCell = (facilitator: Facilitator) => (
    <td key="name" className="px-6 py-4 whitespace-nowrap text-sm font-medium text-foreground">
      <Link
        href={`${base}/${facilitator.slug}/`}
        aria-label={facilitator.displayName}
        className="text-primary hover:text-primary/80"
      >
        {facilitator.displayName}
      </Link>
    </td>
  );

  const newFacilitator = (
    <Link href={`${base}/create/`} className="btn btn-primary px-4 py-2 text-sm">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t("New Facilitator")}</span>
    </Link>
  );

  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="facilitators"
      title={t("Facilitators")}
      subtitle={`${chrome.event.name} · ${isBin ? t("Bin") : t("Facilitators")}`}
      actions={isBin ? undefined : newFacilitator}
    >
      <TabShell tabs={facilitatorTabs(t, base, tab, listSearch(props.filters))}>
        {!isBin && (facilitators.length > 0 || filtersActive) && (
          <Filters props={props} base={base} />
        )}
        {isBin && facilitators.length > 0 && (
          <p className="text-sm text-foreground-muted mb-4">
            {t("Deleted facilitators are off the program. Restore one to bring their byline back.")}
          </p>
        )}
        {isBin && facilitators.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="text-sm text-foreground-muted mr-1">
              {t("Selected:")} <span>{selected.length}</span>
            </span>
            <button
              type="button"
              className="btn btn-secondary text-sm"
              disabled={selected.length === 0}
              onClick={() => bulk("restore")}
            >
              {t("Restore")}
            </button>
          </div>
        )}
        {!isBin && facilitators.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="text-sm text-foreground-muted mr-1">
              {t("Selected:")} <span>{selected.length}</span>
            </span>
            <button
              type="button"
              className="btn btn-danger text-sm"
              disabled={selected.length === 0}
              onClick={() => bulk("delete")}
            >
              {t("Delete")}
            </button>
            <button
              type="button"
              className="btn btn-secondary text-sm"
              disabled={selected.length === 0}
              onClick={() => bulk("mark-guest")}
            >
              {t("Mark as guest")}
            </button>
            <button
              type="button"
              className="btn btn-secondary text-sm"
              disabled={selected.length === 0}
              onClick={mergeSelected}
            >
              {t("Merge selected")}
            </button>
          </div>
        )}
        {facilitators.length > 0 ? (
          <div className="card overflow-x-auto">
            <table className="min-w-full divide-y divide-border">
              <thead className="bg-bg-tertiary">
                <tr>
                  {
                    <th scope="col" className="px-6 py-3 w-12">
                      <input
                        type="checkbox"
                        aria-label={t("Select all facilitators")}
                        checked={selected.length === facilitators.length}
                        onChange={(event) =>
                          setSelected(
                            event.target.checked
                              ? facilitators.map((facilitator) => facilitator.slug)
                              : [],
                          )
                        }
                      />
                    </th>
                  }
                  {isBin ? (
                    <>
                      <th scope="col" className={th}>
                        {t("Name")}
                      </th>
                      <th scope="col" className={th}>
                        {t("Deleted")}
                      </th>
                    </>
                  ) : (
                    shownColumns.map((column) => (
                      <th key={column.key} scope="col" className={th}>
                        {column.label}
                      </th>
                    ))
                  )}
                  <th scope="col" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {facilitators.map((facilitator) => (
                  <tr key={facilitator.slug} className="group/row hover:bg-bg-tertiary">
                    {
                      <td className="px-6 py-4">
                        <input
                          type="checkbox"
                          aria-label={t("Select %(name)s", {
                            name: facilitator.displayName,
                          })}
                          checked={selected.includes(facilitator.slug)}
                          onChange={(event) => toggle(facilitator.slug, event.target.checked)}
                        />
                      </td>
                    }
                    {isBin ? (
                      <>
                        {nameCell(facilitator)}
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                          {facilitator.deletedAt}
                        </td>
                      </>
                    ) : (
                      shownColumns.map((column) =>
                        column.key === "name" ? (
                          nameCell(facilitator)
                        ) : (
                          <td
                            key={column.key}
                            className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted"
                          >
                            {column.key === "guild"
                              ? guildCell(facilitator)
                              : cell(facilitator, column.key)}
                          </td>
                        ),
                      )
                    )}
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      {isBin ? (
                        <button
                          type="button"
                          className="btn btn-secondary text-sm"
                          aria-label={t("Restore %(name)s", {
                            name: facilitator.displayName,
                          })}
                          onClick={() => post(facilitator, "restore")}
                        >
                          {t("Restore")}
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-3 justify-end">
                          {facilitator.accreditationType !== "guest" && (
                            <button
                              type="button"
                              title={t("Mark as guest")}
                              aria-label={t("Mark %(name)s as guest", {
                                name: facilitator.displayName,
                              })}
                              className="text-foreground-muted hover:text-foreground inline-flex items-center"
                              onClick={() => post(facilitator, "mark-guest")}
                            >
                              <Icon icon={userPlusOutline} className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            title={t("Delete")}
                            aria-label={t("Delete %(name)s", {
                              name: facilitator.displayName,
                            })}
                            className="text-foreground-muted hover:text-danger inline-flex items-center"
                            onClick={() => setPending(facilitator)}
                          >
                            <Icon icon={trashOutline} className="w-4 h-4" />
                          </button>
                          {/* NOTE: a full page load, as Django's link is: the form reads the
                              stored answers fresh, and nothing of the list lingers while it loads. */}
                          <a
                            href={`${base}/${facilitator.slug}/edit/`}
                            className="text-primary hover:text-primary/80 inline-flex items-center"
                          >
                            <Icon icon={pencilSquareOutline} className="w-4 h-4 mr-1" />
                            {t("Edit")}
                          </a>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card p-8 text-center">
            {isBin ? (
              <p className="text-foreground-muted">
                {t("The bin is empty. Deleted facilitators land here.")}
              </p>
            ) : filtersActive ? (
              <>
                <p className="text-foreground-muted mb-4">
                  {t("No facilitators match your filters.")}
                </p>
                <Link href={`${base}/`} className="btn btn-secondary text-sm">
                  {t("Clear filters")}
                </Link>
              </>
            ) : (
              <>
                <p className="text-foreground-muted mb-4">{t("No facilitators yet.")}</p>
                {newFacilitator}
              </>
            )}
          </div>
        )}
      </TabShell>
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => (open ? undefined : setPending(null))}
      >
        <AlertDialogBackdrop className="fixed inset-0 z-40 bg-neutral-950/50" />
        <AlertDialogContent className="fixed left-1/2 top-1/3 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-border bg-bg-secondary p-0 shadow-(--shadow-elevated)">
          <div className="flex items-start gap-3 px-6 py-4">
            <span className="mt-0.5 flex-shrink-0 text-danger">
              <Icon icon={exclamationTriangleOutline} className="w-6 h-6" />
            </span>
            <div>
              <AlertDialogTitle className="font-semibold text-foreground text-base">
                {t("Please confirm")}
              </AlertDialogTitle>
              <AlertDialogDescription className="mt-1 text-sm text-foreground-secondary text-pretty">
                {pending
                  ? t(
                      "Delete %(name)s? They disappear from the program; you can restore them later.",
                      {
                        name: pending.displayName,
                      },
                    )
                  : ""}
              </AlertDialogDescription>
            </div>
          </div>
          <div className="flex justify-end gap-2 px-6 pb-4">
            <AlertDialogClose className="btn btn-secondary px-4 py-2 text-sm">
              {t("Cancel")}
            </AlertDialogClose>
            <AlertDialogClose
              className="btn btn-danger"
              onClick={() => {
                if (pending) {
                  post(pending, "delete");
                }
              }}
            >
              {t("Delete")}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
}
