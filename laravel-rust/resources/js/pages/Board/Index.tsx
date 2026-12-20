import { Link, router } from "@inertiajs/react";
import { type FormEvent, useRef } from "react";

import type { BoardCategoryFacet } from "../../generated/BoardCategoryFacet";
import type { BoardFilters } from "../../generated/BoardFilters";
import type { BoardTagFacet } from "../../generated/BoardTagFacet";
import type { ListingCard } from "../../generated/ListingCard";
import type { Pages } from "../../generated/Pages";
import type { Translate } from "../../i18n";

import { Icon } from "../../components/Icon";
import {
  chevronRightOutline,
  clockMini,
  magnifyingGlassOutline,
  mapPinMini,
  megaphoneOutline,
  plusMini,
  userMini,
} from "../../components/icons";
import { Pagination } from "../../components/Pagination";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Checkbox } from "../../tessera/Checkbox";

type T = Translate["t"];

export const seekingLabel = (card: ListingCard, t: T): string =>
  card.seeking === "players" ? t("Looking for players") : t("Looking for a GM");

/** Django's `board/_status.html`: a badge for a draft or a closed listing. */
export function StatusBadge({ card, t }: { card: ListingCard; t: T }) {
  const label =
    card.status === "draft"
      ? t("Draft")
      : card.status === "closed"
        ? card.partyFormed
          ? t("Party formed")
          : t("Ended")
        : null;
  return label === null ? null : (
    <span className="rounded-md bg-bg-tertiary px-1.5 py-0.5 text-xs font-medium text-foreground-muted">
      {label}
    </span>
  );
}

/** Django's `components/_field_pill.html`, one per picked tag. */
export function TagPill({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <span
      className={`inline-flex min-w-0 max-w-[200px] items-center gap-1 rounded-2xl font-medium bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 ${small ? "text-xs" : "text-sm px-2.5"} px-2 py-0.5`}
      title={name}
    >
      <span className="truncate">{name}</span>
    </span>
  );
}

/** Django's `board/_card.html`; `showStatus` is the author's own list, which leaves out the author. */
export function Card({
  card,
  t,
  showStatus = false,
}: {
  card: ListingCard;
  t: T;
  showStatus?: boolean;
}) {
  return (
    <li>
      <Link
        href={`/board/${card.id}/`}
        className="flex flex-col gap-1.5 px-4 py-4 transition-colors duration-150 hover:bg-bg-tertiary"
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium text-coral-700 dark:text-coral-300">
          {seekingLabel(card, t)}
          <StatusBadge card={card} t={t} />
        </span>
        <span className="break-words text-lg font-semibold leading-tight text-foreground-primary">
          {card.title}
        </span>
        <span className="break-words text-sm text-foreground-secondary">{card.what}</span>
        {card.tags.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {card.tags.map((tag) => (
              <TagPill key={tag} name={tag} small />
            ))}
          </span>
        )}
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-foreground-secondary">
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon icon={clockMini} className="size-4 shrink-0" />
            <span className="truncate">{card.when}</span>
          </span>
          {(card.medium || card.place) && (
            <span className="flex min-w-0 items-center gap-1.5">
              <Icon icon={mapPinMini} className="size-4 shrink-0" />
              <span className="truncate">
                {[card.medium, card.place].filter(Boolean).join(" · ")}
              </span>
            </span>
          )}
          {!showStatus && (
            <span className="flex min-w-0 items-center gap-1.5">
              <Icon icon={userMini} className="size-4 shrink-0" />
              <span className="truncate">{card.authorName}</span>
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

const RADIO = "flex items-center gap-2 text-sm text-foreground";

/** Django's `board/_tag_facet_label.html`: a tag's box, name and count of matching listings. */
function TagFacetLabel({ tag }: { tag: BoardTagFacet }) {
  return (
    <label className="flex min-w-0 grow cursor-pointer items-center gap-2 px-1 py-1">
      <Checkbox name="tag" value={String(tag.id)} defaultChecked={tag.selected} />{" "}
      <span className="truncate text-sm text-foreground">{tag.name}</span>{" "}
      <span className="ml-auto text-xs tabular-nums text-foreground-muted">{tag.count}</span>
    </label>
  );
}

/**
 * Django's `board/_tag_facet.html`: one tag among the board filters, recursing through the
 * tags under it. Ticking a tag finds its descendants too, so the count rolls them up.
 */
function TagFacet({ tag }: { tag: BoardTagFacet }) {
  return (
    <li>
      {tag.children.length > 0 ? (
        <details className="group" open={tag.expanded}>
          <summary className="flex cursor-pointer list-none items-center rounded-md hover:bg-bg-tertiary [&::-webkit-details-marker]:hidden">
            <Icon
              icon={chevronRightOutline}
              className="size-4 shrink-0 text-foreground-muted transition-transform group-open:rotate-90"
            />
            <TagFacetLabel tag={tag} />
          </summary>
          <ul className="ml-2 flex flex-col gap-0.5 border-l border-border pl-2">
            {tag.children.map((child) => (
              <TagFacet key={child.id} tag={child} />
            ))}
          </ul>
        </details>
      ) : (
        <div className="flex items-center rounded-md hover:bg-bg-tertiary">
          <span className="size-4 shrink-0" />
          <TagFacetLabel tag={tag} />
        </div>
      )}
    </li>
  );
}

/** Django's `board/index.html`: the filters submit themselves as they change. */
export default function Index({
  shell,
  listings,
  filters,
  facets,
  filtered,
  pages,
  fullPath,
  signedIn,
}: {
  shell: ShellProps;
  listings: ListingCard[];
  filters: BoardFilters;
  facets: BoardCategoryFacet[];
  filtered: boolean;
  pages: Pages;
  fullPath: string;
  signedIn: boolean;
}) {
  const translate = translator(shell.locale);
  const { t } = translate;
  const pageSize = new URL(fullPath, "http://localhost").searchParams.get("page_size");
  const typing = useRef<number | undefined>(undefined);
  const submit = (form: HTMLFormElement) => {
    // The ticked tags travel as Django reads them, one repeated `tag` each.
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (typeof value === "string" && value !== "") query.append(key, value);
    }
    const search = query.toString();
    router.get(
      search ? `/board/?${search}` : "/board/",
      {},
      {
        preserveState: true,
        preserveScroll: true,
        replace: true,
      },
    );
  };
  const onChange = (event: FormEvent<HTMLFormElement>) => {
    const form = event.currentTarget;
    window.clearTimeout(typing.current);
    if ((event.target as HTMLInputElement).type === "search") {
      typing.current = window.setTimeout(() => submit(form), 300);
    } else {
      submit(form);
    }
  };
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-5xl w-full mx-auto">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground">{t("Board")}</h1>
            <p className="mt-1 text-foreground-secondary">
              {t("GMs, players and groups looking for each other.")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {signedIn && (
              <Link href="/board/mine/" className="btn btn-secondary px-4 py-2 text-sm">
                {t("My listings")}
              </Link>
            )}
            <Link href="/board/create/" className="btn btn-primary px-4 py-2 text-sm">
              <Icon icon={plusMini} className="size-4" />
              {t("Add listing")}
            </Link>
          </div>
        </div>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <form
            method="get"
            role="search"
            aria-label={t("Filter listings")}
            onChange={onChange}
            onInput={onChange}
            onSubmit={(event) => {
              event.preventDefault();
              submit(event.currentTarget);
            }}
            className="flex flex-col gap-5 lg:w-72 lg:shrink-0"
          >
            {pageSize !== null && <input type="hidden" name="page_size" value={pageSize} />}
            <fieldset>
              <legend className="text-sm font-medium text-foreground">
                {t("What are you looking for?")}
              </legend>
              <div className="mt-2 flex flex-wrap gap-3">
                {(
                  [
                    ["any", t("Anything")],
                    ["game", t("A game to join")],
                    ["players", t("Players")],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className={RADIO}>
                    <input
                      type="radio"
                      name="looking_for"
                      value={value}
                      defaultChecked={filters.lookingFor === value}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="id_q" className="block mb-1 text-sm font-medium text-foreground">
                {t("Search")}
              </label>
              <input
                id="id_q"
                name="q"
                type="search"
                maxLength={100}
                defaultValue={filters.q}
                placeholder={t("Title or what you'll do")}
                className="w-full border border-border rounded-lg px-4 py-2"
              />
            </div>
            <label className={RADIO}>
              <input type="checkbox" name="closed" defaultChecked={filters.closed} />
              {t("Show closed")}
            </label>
            <div className="flex flex-col gap-5">
              {facets.map((category) => (
                <fieldset key={category.slug}>
                  <legend className="text-sm font-medium text-foreground">{category.name}</legend>
                  <ul className="mt-2 flex flex-col gap-0.5">
                    {category.tags.map((tag) => (
                      <TagFacet key={tag.id} tag={tag} />
                    ))}
                  </ul>
                </fieldset>
              ))}
            </div>
            <button type="submit" className="sr-only">
              {t("Filter")}
            </button>
          </form>
          <div className="min-w-0 grow">
            {listings.length > 0 ? (
              <>
                <ul className="rounded-lg border border-border bg-bg-secondary divide-y divide-border overflow-hidden">
                  {listings.map((card) => (
                    <Card key={card.id} card={card} t={t} />
                  ))}
                </ul>
                <Pagination pages={pages} path={fullPath} translate={translate} />
              </>
            ) : filtered ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl bg-bg-secondary p-8 text-center">
                <Icon icon={magnifyingGlassOutline} className="size-10 text-foreground-muted" />
                <p className="font-semibold text-foreground">
                  {t("No listings match these filters")}
                </p>
                <Link href="/board/" className="btn btn-secondary px-4 py-2 text-sm">
                  {t("Clear filters")}
                </Link>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 rounded-2xl bg-bg-secondary p-8 text-center">
                <Icon icon={megaphoneOutline} className="size-10 text-foreground-muted" />
                <p className="font-semibold text-foreground">{t("No listings yet")}</p>
                <p className="text-foreground-secondary">
                  {t("Looking for players or a GM? Add the first listing.")}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}
