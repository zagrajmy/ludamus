// Django's command-menu/menu.tsx: cmdk's listbox in cmdk's own dialog, styled after shadcn's
// Command. Its rows come from the shell (command-menu.ts holds the latest); picking a link row
// goes there, picking a button row runs it.

import { Button } from "@ui-sdk/react/button";
import { Command, defaultFilter } from "cmdk";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";

import type { CommandEntries } from "../generated/CommandEntries";

import { normalizeText } from "../components/event/schedule";
import { Icon, type IconData } from "../components/Icon";
import {
  arrowLeftMini,
  checkMini,
  chevronRightMini,
  magnifyingGlassMini,
} from "../components/icons";

type Entry = { label: string; hint?: string; glyph: IconData | string; keywords?: string[] };

export type CommandItem = Entry & {
  checked?: boolean;
  lang?: string;
  href?: string;
  run?: () => void;
};

/** One row that opens a list of its own. */
export type CommandSubmenu = Entry & { items: CommandItem[] };

export type CommandGroup = {
  heading: string;
  rows: (CommandItem | CommandSubmenu)[];
  /** Stays out of the menu until something is typed: it can hold every event of a sphere. */
  searchOnly?: boolean;
};

export type CommandCopy = {
  title: string;
  placeholder: string;
  empty: string;
  back: string;
  entriesError: string;
};

/** The groups made from what `/command-menu/` answered, built by the shell in its language. */
export type EntryGroups = (entries: CommandEntries) => CommandGroup[];

export type CommandData = {
  copy: CommandCopy;
  /** The fixed groups; the fetched entries go after the first one, above the settings. */
  groups: CommandGroup[];
  /** Where a signed-in person's own entries come from; `null` for a visitor. */
  entriesUrl: string | null;
  entryGroups: EntryGroups;
};

/** What the menu fetched beside its fixed groups: entries, nothing to fetch, or a failure. */
export type Fetched = CommandEntries | "none" | "failed";

const withEntries = (data: CommandData, fetched: Fetched): CommandGroup[] => {
  if (fetched === "none" || fetched === "failed") return data.groups;
  const [first, ...rest] = data.groups;
  return [...(first ? [first] : []), ...data.entryGroups(fetched), ...rest];
};

const run = (item: CommandItem): void => {
  if (item.run) item.run();
  else if (item.href !== undefined) globalThis.location.assign(item.href);
};

// cmdk's own matcher, with both sides folded like the page's other searches
// so "jezyk" finds "Język".
const foldedFilter = (value: string, search: string, keywords: string[] = []): number =>
  defaultFilter(normalizeText(value), normalizeText(search), keywords.map(normalizeText));

function Glyph({ glyph, className }: { glyph: IconData | string; className: string }) {
  return (
    <span aria-hidden="true" className={className}>
      {typeof glyph === "string" ? glyph : <Icon icon={glyph} className="size-4" />}
    </span>
  );
}

/** The search field's way back from a submenu to the top list. */
function BackButton({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <Button
      aria-label={label}
      className="-ml-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-foreground-secondary hover:bg-bg-secondary"
      onClick={onBack}
    >
      <Glyph className="size-4" glyph={arrowLeftMini} />
    </Button>
  );
}

const ROW =
  "flex cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-sm select-none data-[selected=true]:bg-bg-tertiary";
const ROW_ICON = "grid size-4 shrink-0 place-items-center leading-none opacity-60";
const ROW_HINT = "ml-auto shrink-0 pl-2 text-xs text-foreground-muted";
const GROUP =
  "p-1 **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-foreground-muted";

const hintOf = (submenu: CommandSubmenu): string =>
  submenu.items.find((item) => item.checked)?.label ?? "";

function Palette({
  close,
  data,
  fetched,
}: {
  close: () => void;
  data: CommandData;
  fetched: Fetched;
}) {
  const { copy } = data;
  const groups = withEntries(data, fetched);
  const [page, setPage] = useState<CommandSubmenu | null>(null);
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // A click on a row or on Back takes focus with it; typing belongs here.
  useEffect(() => input.current?.focus(), [page]);

  const leave = (): void => {
    setPage(null);
    setSearch("");
  };

  // NOTE: cmdk's dialog closes on Escape from a capture listener on the
  // document, and offers no hook to refuse. One on the window runs first.
  useEffect(() => {
    if (!page) return undefined;
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      leave();
    };
    globalThis.addEventListener("keydown", onEscape, true);
    return () => globalThis.removeEventListener("keydown", onEscape, true);
  }, [page]);

  // cmdk tells rows apart by value, and two rows may share a name.
  const taken = new Set<string>();
  const valueOf = (label: string, hint: string): string => {
    const base = hint ? `${label} ${hint}` : label;
    let value = base;
    for (let copyNumber = 2; taken.has(value); copyNumber++) value = `${base} ${copyNumber}`;
    taken.add(value);
    return value;
  };

  // NOTE: a link row is a real link, so the browser's own gestures work on
  // it: a modified click or a middle click opens another tab, and the context
  // menu offers the address. A plain click or Enter goes through `run`.
  const besideThisTab = useRef(false);

  const itemRow = (item: CommandItem, keywords: string[]) => {
    const value = valueOf(item.label, item.hint ?? "");
    const body: ReactNode = (
      <>
        <Glyph className={ROW_ICON} glyph={item.glyph} />
        <span className="truncate">{item.label}</span>
        {item.hint && <span className={ROW_HINT}>{item.hint}</span>}
        {item.checked && <Glyph className="ml-auto size-4 shrink-0" glyph={checkMini} />}
      </>
    );
    return (
      <Command.Item
        aria-current={item.checked || undefined}
        asChild={item.href !== undefined}
        className={ROW}
        key={value}
        keywords={[...keywords, ...(item.keywords ?? [])]}
        lang={item.lang}
        onSelect={() => {
          if (besideThisTab.current) {
            besideThisTab.current = false;
            return;
          }
          close();
          run(item);
        }}
        value={value}
      >
        {item.href === undefined ? (
          body
        ) : (
          <a
            draggable={false}
            href={item.href}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) besideThisTab.current = true;
              else event.preventDefault();
            }}
            tabIndex={-1}
          >
            {body}
          </a>
        )}
      </Command.Item>
    );
  };

  const submenuRow = (submenu: CommandSubmenu, heading: string) => {
    const hint = hintOf(submenu);
    const value = valueOf(submenu.label, hint);
    return (
      <Command.Item
        aria-haspopup="listbox"
        className={ROW}
        key={value}
        keywords={[heading, ...(submenu.keywords ?? [])]}
        onSelect={() => {
          setPage(submenu);
          setSearch("");
        }}
        value={value}
      >
        <Glyph className={ROW_ICON} glyph={submenu.glyph} />
        <span className="truncate">{submenu.label}</span>
        <span className={ROW_HINT}>{hint}</span>
        <Glyph className="size-4 shrink-0 opacity-60" glyph={chevronRightMini} />
      </Command.Item>
    );
  };

  return (
    <>
      {/* NOTE: no focus ring. Focus never leaves this field while the menu is
          open, so the caret says where typing goes; the row highlight below
          says what Enter runs. */}
      <div className="m-1 mb-0 flex h-9 items-center gap-2 rounded-lg border border-border/60 bg-bg-tertiary px-2.5">
        {page ? (
          <BackButton label={copy.back} onBack={leave} />
        ) : (
          <Glyph className="size-4 shrink-0 opacity-50" glyph={magnifyingGlassMini} />
        )}
        <Command.Input
          className="w-full bg-transparent text-sm caret-primary outline-none placeholder:text-foreground-muted focus-visible:shadow-none!"
          onKeyDown={(event) => {
            if (event.key === "Backspace" && search === "" && page) leave();
          }}
          onValueChange={setSearch}
          placeholder={page ? page.label : copy.placeholder}
          ref={input}
          value={search}
        />
      </div>
      <Command.List
        className="max-h-[min(26rem,60dvh)] scroll-py-1 overflow-x-hidden overflow-y-auto [scrollbar-width:thin]"
        label={page ? page.label : copy.title}
      >
        <Command.Empty className="px-4 py-6 text-center text-sm text-foreground-muted">
          {fetched === "failed" && !page ? copy.entriesError : copy.empty}
        </Command.Empty>
        {page ? (
          // No heading: the field above already names this list.
          <Command.Group className={GROUP}>
            {page.items.map((item) => itemRow(item, []))}
          </Command.Group>
        ) : (
          groups
            .filter((group) => search !== "" || !group.searchOnly)
            .map((group) => (
              <Command.Group className={GROUP} heading={group.heading} key={group.heading}>
                {group.rows.flatMap((row) =>
                  "items" in row
                    ? [
                        submenuRow(row, group.heading),
                        // Typing reaches into a submenu without opening it.
                        ...(search === ""
                          ? []
                          : row.items.map((item) =>
                              itemRow(item, [row.label, ...(row.keywords ?? [])]),
                            )),
                      ]
                    : [itemRow(row, [group.heading])],
                )}
              </Command.Group>
            ))
        )}
      </Command.List>
    </>
  );
}

export function mountCommandMenu(
  rows: {
    read: () => CommandData | undefined;
    subscribe: (listener: () => void) => () => void;
  },
  fetched: Fetched,
): { toggle: () => void } {
  let open = false;
  const listeners = new Set<() => void>();
  // NOTE: a native modal dialog owns the top layer and makes the rest of the
  // page inert, so the menu is a modal dialog too: the newest one is on top.
  // It has no box of its own; cmdk's overlay and panel are fixed inside it.
  const host = document.createElement("dialog");
  host.className =
    "m-0 size-0 max-h-none max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-transparent";
  // NOTE: cmdk's dialog hands focus back to a Radix trigger only, and it has
  // none: the menu opens from a shortcut or a button outside its tree.
  let opener: Element | null = null;
  const setOpen = (next: boolean): void => {
    if (next === open) return;
    if (next) opener = document.activeElement;
    open = next;
    if (next) host.showModal();
    else host.close();
    for (const listener of listeners) listener();
    if (!next && opener instanceof HTMLElement) {
      const target = opener;
      setTimeout(() => target.focus());
    }
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  function Mounted() {
    const isOpen = useSyncExternalStore(subscribe, () => open);
    const data = useSyncExternalStore(rows.subscribe, rows.read);
    if (data === undefined) return null;
    return (
      <Command.Dialog
        container={host}
        contentClassName="fixed top-[20dvh] left-1/2 z-60 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-bg-secondary p-1 text-foreground shadow-(--shadow-elevated) transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none starting:scale-95 starting:opacity-0"
        filter={foldedFilter}
        label={data.copy.title}
        loop
        onOpenChange={setOpen}
        open={isOpen}
        overlayClassName="fixed inset-0 z-60 bg-neutral-950/40 transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0"
      >
        {/* Unmounted with the dialog, so each opening starts at the top level. */}
        <Palette close={() => setOpen(false)} data={data} fetched={fetched} />
      </Command.Dialog>
    );
  }

  host.addEventListener("cancel", (event) => event.preventDefault());
  // The browser may close the dialog on a second Escape without asking.
  host.addEventListener("close", () => setOpen(false));
  document.body.append(host);
  createRoot(host).render(<Mounted />);
  return { toggle: () => setOpen(!open) };
}
