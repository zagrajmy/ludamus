import { Link, router } from "@inertiajs/react";
import { useEffect, useRef, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { Facilitator } from "../../generated/Facilitator";
import type { FacilitatorFieldFilter } from "../../generated/FacilitatorFieldFilter";
import type { FacilitatorFilters } from "../../generated/FacilitatorFilters";
import type { GuildMark } from "../../generated/GuildMark";
import type { ListColumn } from "../../generated/ListColumn";
import type { Pages } from "../../generated/Pages";
import type { ShellProps } from "../../layouts/Shell";

import { GuildAttach, GuildMarkImage } from "../../components/GuildAttach";
import { Icon } from "../../components/Icon";
import {
  handRaisedOutline,
  pencilSquareOutline,
  plusOutline,
  trashOutline,
  userMinusOutline,
  userPlusOutline,
} from "../../components/icons";
import { Pagination } from "../../components/Pagination";
import { SortTh } from "../../components/SortTh";
import { type Translate, translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { Button, HiddenSubmit, IconButton } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { ConfirmDialog } from "../../tessera/Dialog";
import { HiddenInput, Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
import { Table } from "../../tessera/Table";

export type { Choice };

type Props = {
  shell: ShellProps;
  chrome: Chrome;
  tab: "list" | "bin";
  facilitators: Facilitator[];
  filters: FacilitatorFilters;
  fieldFilters: FacilitatorFieldFilter[];
  filtersActive: boolean;
  accreditationTypes: Choice[];
  columns: ListColumn[];
  guildOptions: GuildMark[];
  pages: Pages;
  fullPath: string;
};

const SEARCH_DELAY_MS = 300;
const DEFAULT_SORT = "name";
const FIRST_CELL_LENGTH = 50;
const CELL_LENGTH = 40;

/** Django's `truncatechars`: at most `length` characters, the last one an ellipsis. */
function truncate(value: string, length: number) {
  const characters = [...value];
  return characters.length > length ? `${characters.slice(0, length - 1).join("")}…` : value;
}

type Pending = {
  facilitator: Facilitator;
  action: "delete" | "assign-organizer" | "unassign-organizer";
};

/** What a row's confirm dialog asks and what its button says, as Django's `data-confirm` does. */
function confirmCopy(t: Translate["t"], { facilitator, action }: Pending) {
  const name = { name: facilitator.displayName };
  switch (action) {
    case "assign-organizer":
      return {
        message: t("Take %(name)s on? You handle them until you step down.", name),
        accept: t("Assign to me"),
      };
    case "unassign-organizer":
      return {
        message: t("Step down from %(name)s? Anyone can take them on afterwards.", name),
        accept: t("Step down"),
      };
    default:
      return {
        message: t(
          "Delete %(name)s? They disappear from the program; you can restore them later.",
          name,
        ),
        accept: t("Delete"),
      };
  }
}

/** Django's `column_values`: a built-in column's text, or the answer to a `field_<pk>` column. */
function cell(facilitator: Facilitator, key: string): string {
  switch (key) {
    case "name":
      return facilitator.displayName;
    case "linked":
      return facilitator.linked;
    case "sessions":
      return String(facilitator.sessions);
    case "accreditation":
      return facilitator.accreditation;
    case "organizer":
      return facilitator.organizer ?? "—";
    default:
      return facilitator.cells[key] ?? "";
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
function listSearch(filters: Props["filters"], fieldFilters: FacilitatorFieldFilter[]) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters ?? {})) {
    if (value && !(name === "sort" && value === DEFAULT_SORT)) params.set(name, value);
  }
  for (const field of fieldFilters) {
    if (field.value) params.set(field.key, field.value);
  }
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
}

function Filters({ props, base }: { props: Props; base: string }) {
  const { t } = translator(props.shell.locale);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    // Clear and history traversal can leave this form mounted until the next page arrives.
    const cancel = () => window.clearTimeout(timer.current);
    const stop = router.on("start", cancel);
    window.addEventListener("popstate", cancel);
    return () => {
      cancel();
      stop();
      window.removeEventListener("popstate", cancel);
    };
  }, []);
  const apply = (form: HTMLFormElement) => {
    window.clearTimeout(timer.current);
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
        onChange={({ currentTarget, target }) => {
          if (target instanceof HTMLInputElement && target.name === "search" && target.value) {
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => apply(currentTarget), SEARCH_DELAY_MS);
          } else {
            apply(currentTarget);
          }
        }}
      >
        {props.filters.sort && props.filters.sort !== DEFAULT_SORT && (
          <HiddenInput name="sort" value={props.filters.sort} />
        )}
        <div className="w-full sm:w-64 min-w-0">
          <Label htmlFor="filter-search">{t("Search")}</Label>
          <Input
            id="filter-search"
            name="search"
            defaultValue={props.filters.search ?? ""}
            placeholder={t("Name, linked user or field values")}
          />
        </div>
        <div className="w-full sm:w-48 min-w-0">
          <Label htmlFor="filter-accreditation">{t("Accreditation")}</Label>
          <Select
            id="filter-accreditation"
            name="accreditation"
            defaultValue={props.filters.accreditation ?? ""}
            className="truncate"
          >
            <option value="">{t("All accreditations")}</option>
            {props.accreditationTypes.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-full sm:w-48 min-w-0">
          <Label htmlFor="filter-organizer">{t("Organizer")}</Label>
          <Select
            id="filter-organizer"
            name="organizer"
            defaultValue={props.filters.organizer ?? ""}
            className="truncate"
          >
            <option value="">{t("All organizers")}</option>
            <option value="mine">{t("Mine")}</option>
            <option value="unassigned">{t("Nobody")}</option>
          </Select>
        </div>
        {props.fieldFilters.map((field) => (
          <div key={field.key} className="w-full sm:w-48 min-w-0">
            <Label htmlFor={`filter-${field.key}`}>{field.name}</Label>
            {field.isCheckbox ? (
              <div className="flex items-center h-9">
                <Checkbox
                  id={`filter-${field.key}`}
                  name={field.key}
                  value="true"
                  defaultChecked={field.value !== ""}
                  aria-label={field.name}
                />
              </div>
            ) : (
              <Select
                id={`filter-${field.key}`}
                name={field.key}
                defaultValue={field.value}
                className="truncate"
              >
                <option value="">—</option>
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}
          </div>
        ))}
        <div className="flex items-center gap-2">
          <HiddenSubmit>{t("Filter")}</HiddenSubmit>
          <Button href={`${base}/`} visit variant="secondary">
            {t("Clear")}
          </Button>
        </div>
      </form>
    </div>
  );
}

export default function Facilitators(props: Props) {
  const { shell, chrome, tab, facilitators, filtersActive } = props;
  const translate = translator(shell.locale);
  const { t } = translate;
  const base = `/panel/event/${chrome.event.slug}/facilitators`;
  const here = props.fullPath;
  const [pending, setPending] = useState<Pending | null>(null);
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
  /** Django's `_facilitator_cell.html`: the guild's mark, or the column's text cut to fit. */
  const cellContent = (facilitator: Facilitator, key: string, length: number) => {
    if (key !== "guild") return truncate(cell(facilitator, key), length);
    return facilitator.guild ? (
      <span className="inline-flex items-center gap-1.5">
        <GuildMarkImage guild={facilitator.guild} size="size-5" t={t} />
        {facilitator.guild.name}
      </span>
    ) : (
      "—"
    );
  };
  /** One list cell. The first column carries the link, whichever column the organizer put there. */
  const listCell = (facilitator: Facilitator, column: ListColumn, first: boolean) => {
    const key = column.key;
    return (
      <td
        key={key}
        data-ph-block={column.personal ? "" : undefined}
        title={cell(facilitator, key) || undefined}
        className={`px-6 py-4 whitespace-nowrap text-sm ${first ? "font-medium text-foreground" : "text-foreground-muted"}`}
      >
        {first ? (
          <Link
            href={`${base}/${facilitator.slug}/`}
            aria-label={facilitator.displayName}
            className="text-primary hover:text-primary/80"
          >
            {cellContent(facilitator, key, FIRST_CELL_LENGTH)}
          </Link>
        ) : (
          cellContent(facilitator, key, CELL_LENGTH)
        )}
        {key === "guild" &&
          !facilitator.guild && (
            // Lit on row hover, keyboard focus, or while the menu is open.
            <span className="inline-block align-middle opacity-0 transition group-hover/row:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
              <GuildAttach
                action={`${base}/${facilitator.slug}/do/assign-guild`}
                name={facilitator.displayName}
                options={props.guildOptions}
                t={t}
              />
            </span>
          )}
      </td>
    );
  };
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
    <Button href={`${base}/create/`} visit icon={plusOutline}>
      {t("New Facilitator")}
    </Button>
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
      <TabShell tabs={facilitatorTabs(t, base, tab, listSearch(props.filters, props.fieldFilters))}>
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
            <Button
              type="button"
              variant="secondary"
              size="btn-sm"
              disabled={selected.length === 0}
              onClick={() => bulk("restore")}
            >
              {t("Restore")}
            </Button>
          </div>
        )}
        {!isBin && facilitators.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="text-sm text-foreground-muted mr-1">
              {t("Selected:")} <span>{selected.length}</span>
            </span>
            <Button
              type="button"
              variant="danger"
              size="btn-sm"
              disabled={selected.length === 0}
              onClick={() => bulk("delete")}
            >
              {t("Delete")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="btn-sm"
              disabled={selected.length === 0}
              onClick={() => bulk("mark-guest")}
            >
              {t("Mark as guest")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="btn-sm"
              disabled={selected.length === 0}
              onClick={mergeSelected}
            >
              {t("Merge selected")}
            </Button>
          </div>
        )}
        {facilitators.length > 0 ? (
          <Table>
            <thead className="bg-bg-tertiary">
              <tr>
                {
                  <th scope="col" className="px-6 py-3 w-12">
                    <Checkbox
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
                    <SortTh
                      key={column.key}
                      column={column.key}
                      label={column.label}
                      sort={props.filters.sort ?? DEFAULT_SORT}
                      path={props.fullPath}
                    />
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
                      <Checkbox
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
                    shownColumns.map((column, index) => listCell(facilitator, column, index === 0))
                  )}
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    {isBin ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="btn-sm"
                        aria-label={t("Restore %(name)s", {
                          name: facilitator.displayName,
                        })}
                        onClick={() => post(facilitator, "restore")}
                      >
                        {t("Restore")}
                      </Button>
                    ) : (
                      <div className="inline-flex items-center gap-3 justify-end">
                        {facilitator.isUnassigned ? (
                          <IconButton
                            title={t("Assign to me")}
                            label={t("Become the organizer of %(name)s", {
                              name: facilitator.displayName,
                            })}
                            className="text-foreground-muted hover:text-foreground inline-flex items-center"
                            onClick={() => setPending({ facilitator, action: "assign-organizer" })}
                            icon={handRaisedOutline}
                            iconClassName="w-4 h-4"
                            bare
                          />
                        ) : (
                          facilitator.canStepDown && (
                            <IconButton
                              title={t("Step down")}
                              label={t("Step down from %(name)s", {
                                name: facilitator.displayName,
                              })}
                              className="text-foreground-muted hover:text-foreground inline-flex items-center"
                              onClick={() =>
                                setPending({ facilitator, action: "unassign-organizer" })
                              }
                              icon={userMinusOutline}
                              iconClassName="w-4 h-4"
                              bare
                            />
                          )
                        )}
                        {facilitator.accreditationType !== "guest" && (
                          <IconButton
                            title={t("Mark as guest")}
                            label={t("Mark %(name)s as guest", {
                              name: facilitator.displayName,
                            })}
                            className="text-foreground-muted hover:text-foreground inline-flex items-center"
                            onClick={() => post(facilitator, "mark-guest")}
                            icon={userPlusOutline}
                            iconClassName="w-4 h-4"
                            bare
                          />
                        )}
                        <IconButton
                          title={t("Delete")}
                          label={t("Delete %(name)s", {
                            name: facilitator.displayName,
                          })}
                          className="text-foreground-muted hover:text-danger inline-flex items-center"
                          onClick={() => setPending({ facilitator, action: "delete" })}
                          icon={trashOutline}
                          iconClassName="w-4 h-4"
                          bare
                        />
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
          </Table>
        ) : null}
        {facilitators.length > 0 ? (
          <Pagination pages={props.pages} path={props.fullPath} translate={translate} />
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
                <Button href={`${base}/`} visit variant="secondary" size="btn-sm">
                  {t("Clear filters")}
                </Button>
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
      <ConfirmDialog
        open={pending !== null}
        message={pending ? confirmCopy(t, pending).message : ""}
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: pending ? confirmCopy(t, pending).accept : "",
        }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending) post(pending.facilitator, pending.action);
        }}
      />
    </PanelLayout>
  );
}
