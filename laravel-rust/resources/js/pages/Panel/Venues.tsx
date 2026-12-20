import { router } from "@inertiajs/react";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ProgrammeSpace } from "../../generated/ProgrammeSpace";
import type { VenueNode as Node } from "../../generated/VenueNode";
import type { VenueView } from "../../generated/VenueView";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import {
  bars3Outline,
  buildingOffice2Outline,
  clipboardDocumentOutline,
  documentDuplicateOutline,
  ellipsisHorizontalOutline,
  exclamationTriangleOutline,
  mapPinMini,
  pencilSquareOutline,
  plusOutline,
  rectangleGroupOutline,
  square3Stack3dOutline,
  tagOutline,
  trashOutline,
} from "../../components/icons";
import { ProgrammeOrder, VenuePathPreviews } from "../../components/ProgrammeOrder";
import {
  ROOT_DROP_TARGET,
  type RowHandle,
  SiblingList,
  type TreeApi,
  useTreeApi,
} from "../../components/VenueTree";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { pinIfClipped } from "../../menu-pin";
import { InfoPopover } from "../../tessera/InfoPopover";

type T = ReturnType<typeof translator>;

const ICON_BUTTON =
  "icon-btn icon-btn-clear text-foreground-muted group-hover:text-foreground-secondary group-focus-within:text-foreground-secondary hover:text-foreground";

function fill(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`%(${key})s`, value),
    template,
  );
}

/** Django's `data-menu`: a button that shows its panel until a click lands elsewhere. */
function RowMenu({
  node,
  base,
  canCopy,
  onDelete,
  t,
}: {
  node: Node;
  base: string;
  canCopy: boolean;
  onDelete: (node: Node) => void;
  t: T;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !panel.current || !button.current) return undefined;
    return pinIfClipped(panel.current, button.current, () => setOpen(false));
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !root.current?.contains(event.target as globalThis.Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div className="relative inline-block" data-menu ref={root}>
      <button
        ref={button}
        type="button"
        data-menu-button
        className={ICON_BUTTON}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={fill(t.t("More actions for %(name)s"), { name: node.name })}
        onClick={() => setOpen(!open)}
      >
        <Icon icon={ellipsisHorizontalOutline} className="w-4 h-4" />
      </button>
      <div ref={panel} data-menu-panel hidden={!open} className="absolute right-0 z-10 mt-2">
        <div className="w-44 rounded-lg border border-border bg-bg-secondary shadow-lg">
          <form
            method="post"
            action={`${base}/${node.id}/do/duplicate`}
            onSubmit={(event) => {
              event.preventDefault();
              setOpen(false);
              router.post(`${base}/${node.id}/do/duplicate`);
            }}
          >
            <CsrfField />
            <button
              type="submit"
              className="flex w-full items-center rounded-t-lg px-4 py-2 text-sm text-foreground-secondary hover:bg-bg-tertiary"
            >
              <Icon icon={documentDuplicateOutline} className="mr-2 w-4 h-4" />
              {t.t("Duplicate")}
            </button>
          </form>
          {canCopy && (
            <a
              href={`${base}/${node.id}/do/copy`}
              className="flex items-center px-4 py-2 text-sm text-foreground-secondary hover:bg-bg-tertiary"
            >
              <Icon icon={clipboardDocumentOutline} className="mr-2 w-4 h-4" />
              {t.t("Copy to event")}
            </a>
          )}
          <hr className="my-1" />
          {node.undeletable ? (
            <p className="flex items-center px-4 py-2 text-sm text-foreground-muted">
              <Icon icon={trashOutline} className="mr-2 w-4 h-4 opacity-60" />
              {t.t("Has scheduled sessions")}
            </p>
          ) : (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onDelete(node);
              }}
              className="flex w-full items-center rounded-b-lg px-4 py-2 text-sm text-danger hover:bg-danger-bg"
            >
              <Icon icon={trashOutline} className="mr-2 w-4 h-4" />
              {t.t("Delete")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

type TreeContext = {
  api: TreeApi;
  base: string;
  canCopy: boolean;
  noChildrenReason: string;
  onDelete: (node: Node) => void;
  t: T;
};

const ROW_CLASS =
  "block data-[grabbed]:rounded-lg data-[grabbed]:bg-bg-tertiary data-[grabbed]:ring-2 data-[grabbed]:ring-primary data-[dragging]:relative data-[dragging]:z-10 data-[dragging]:opacity-80";
const HANDLE_CLASS =
  "icon-btn icon-btn-clear cursor-grab touch-none text-foreground-muted active:cursor-grabbing";

function SpaceNode({
  node,
  handle,
  context,
}: {
  node: Node;
  handle: RowHandle;
  context: TreeContext;
}) {
  const { base, t } = context;
  const [expanded, setExpanded] = useState(true);
  const isLeaf = node.children.length === 0;
  const childrenId = `space-children-${node.id}`;
  const keys = {
    onKeyDown: handle.onKeyDown,
    onKeyUp: handle.onKeyUp,
    onPointerDown: handle.onPointerDown,
  };
  return (
    <li
      role="listitem"
      className={ROW_CLASS}
      data-space-node
      data-space-id={node.id}
      data-grabbed={handle.grabbed ? "" : undefined}
      data-dragging={handle.dragging ? "" : undefined}
    >
      <div className="group flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-bg-tertiary">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isLeaf ? (
            <button
              type="button"
              data-drag-handle
              className={HANDLE_CLASS}
              aria-describedby="space-reorder-keys"
              aria-label={fill(t.t("Reorder %(name)s"), { name: node.name })}
              {...keys}
            >
              <Icon icon={bars3Outline} className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              data-drag-handle
              className={HANDLE_CLASS}
              aria-expanded={expanded}
              aria-controls={childrenId}
              aria-describedby="space-branch-keys"
              aria-label={fill(t.t("Reorder or toggle %(name)s"), { name: node.name })}
              onClick={() => setExpanded(!expanded)}
              {...keys}
            >
              <Icon icon={bars3Outline} className="w-4 h-4" />
            </button>
          )}
          {isLeaf ? (
            <>
              <Icon icon={square3Stack3dOutline} className="w-4 h-4 shrink-0 text-success" />
              <span className="sr-only">{t.t("Room")}</span>
            </>
          ) : (
            <>
              <Icon icon={rectangleGroupOutline} className="w-4 h-4 shrink-0 text-info" />
              <span className="sr-only">{t.t("Group")}</span>
            </>
          )}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate font-medium text-foreground" title={node.name}>
              {node.name}
            </span>
            {node.location !== "" && (
              <span
                className="max-w-full truncate text-xs text-foreground-muted"
                title={node.location}
              >
                <Icon icon={mapPinMini} className="mr-0.5 inline w-3 h-3" />
                {node.location}
              </span>
            )}
            {isLeaf && node.capacity !== null && (
              <span className="whitespace-nowrap text-xs tabular-nums text-foreground-muted">
                {t
                  .n("%(counter)s seat", "%(counter)s seats", node.capacity)
                  .replace("%(counter)s", String(node.capacity))}
              </span>
            )}
            {node.tracks.length > 0 && (
              <ul className="flex min-w-0 flex-wrap items-center gap-1">
                {node.tracks.slice(0, 3).map((track) => (
                  <li key={track} className="flex min-w-0">
                    <span
                      className="inline-flex min-w-0 items-center gap-1 rounded-full bg-bg-tertiary px-2 py-0.5 text-xs text-foreground-secondary"
                      title={track}
                    >
                      <Icon icon={tagOutline} className="w-3 h-3 shrink-0" />
                      <span className="truncate">{track}</span>
                    </span>
                  </li>
                ))}
                {node.tracks.length > 3 && (
                  <li className="flex">
                    <span
                      className="inline-flex items-center rounded-2xl bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 text-xs px-2 py-0.5 font-medium"
                      title={node.tracks.slice(3).join(", ")}
                    >
                      +{node.tracks.length - 3}
                      <span className="sr-only">: {node.tracks.slice(3).join(", ")}</span>
                    </span>
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center">
          {node.acceptsChildren ? (
            <a
              href={`${base}/${node.id}/create/`}
              className={ICON_BUTTON}
              aria-label={fill(t.t("Add a space inside %(name)s"), { name: node.name })}
            >
              <Icon icon={plusOutline} className="w-4 h-4" />
            </a>
          ) : (
            <>
              <button
                type="button"
                className={ICON_BUTTON}
                aria-disabled="true"
                title={context.noChildrenReason}
                aria-describedby={`no-children-${node.id}`}
                aria-label={fill(t.t("Add a space inside %(name)s"), { name: node.name })}
              >
                <Icon icon={plusOutline} className="w-4 h-4" />
              </button>
              <span id={`no-children-${node.id}`} className="sr-only">
                {context.noChildrenReason}
              </span>
            </>
          )}
          <a
            href={`${base}/${node.id}/edit/`}
            className={ICON_BUTTON}
            aria-label={fill(t.t("Edit %(name)s"), { name: node.name })}
          >
            <Icon icon={pencilSquareOutline} className="w-4 h-4" />
          </a>
          <RowMenu
            node={node}
            base={base}
            canCopy={context.canCopy}
            onDelete={context.onDelete}
            t={t}
          />
        </div>
      </div>
      {!isLeaf && (
        <SiblingList
          api={context.api}
          parent={node.id}
          nodes={node.children}
          id={childrenId}
          hidden={!expanded}
          className="relative ml-5 block pl-1 before:absolute before:inset-y-0 before:left-0 before:w-4 before:cursor-pointer before:border-l before:border-border before:transition-colors before:content-[''] hover:before:border-foreground-muted"
          onBranchClick={() => setExpanded(false)}
          render={(child, childHandle) => (
            <SpaceNode key={child.id} node={child} handle={childHandle} context={context} />
          )}
        />
      )}
    </li>
  );
}

/** Django's `panel/spaces.html`, the Physical layout tab: the event's spaces as a tree. */
export default function Venues({
  shell,
  chrome,
  tree,
  noChildrenReason,
  view,
  programme,
  preview,
}: {
  shell: ShellProps;
  chrome: Chrome;
  tree: Node[];
  noChildrenReason: string;
  view: VenueView;
  programme: ProgrammeSpace[];
  preview: string[] | null;
}) {
  const t = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/venues`;
  const [doomed, setDoomed] = useState<Node | null>(null);
  const create = (
    <a href={`${base}/create/`} className="btn btn-primary px-4 py-2 text-sm">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t.t("New top-level space")}</span>
    </a>
  );
  const tabs = [
    { key: "layout", href: `${base}/`, label: t.t("Physical layout"), active: view === "layout" },
    {
      key: "programme",
      href: `${base}/?view=programme`,
      label: t.t("Programme order"),
      active: view === "programme",
    },
  ];
  const { api, announcement, dropTarget } = useTreeApi(t, base);
  const nested = tree.some((node) => node.children.length > 0);
  const context: TreeContext = {
    api,
    base,
    canCopy: chrome.events.length > 1,
    noChildrenReason,
    onDelete: setDoomed,
    t,
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="venues"
      title={t.t("Venues")}
      titleAdornment={
        <InfoPopover
          title={t.t("What are venues?")}
          body={t.t(
            "Build the physical hierarchy here, from buildings and floors down to rooms. Use Programme order to arrange scheduled rooms independently for participants and timetables.",
          )}
        />
      }
      subtitle={`${chrome.event.name} · ${view === "programme" ? t.t("Programme order") : t.t("Physical layout")}`}
      actions={view === "layout" ? create : undefined}
    >
      <TabShell tabs={tabs}>
        {view === "programme" ? (
          <ProgrammeOrder rows={programme} base={base} t={t.t} />
        ) : tree.length > 0 ? (
          <>
            {nested && (
              <div
                id={ROOT_DROP_TARGET}
                data-armed={dropTarget.armed ? "" : undefined}
                data-over={dropTarget.over ? "" : undefined}
                className="mb-2 flex min-h-11 items-center justify-center rounded-lg border border-dashed border-transparent px-4 py-2 text-center text-xs text-foreground-muted transition-colors data-[armed]:border-border data-[over]:border-primary data-[over]:bg-primary/5 data-[over]:text-primary"
              >
                {t.t(
                  "Drop a nested space here to move it to the top level. Keyboard: focus its handle and press Left Arrow.",
                )}
              </div>
            )}
            <p id="space-reorder-keys" hidden>
              {t.t(
                "Press Space to pick up, Up and Down Arrow to move, Space to drop, Escape to cancel. Before picking up, Left Arrow moves a nested space to the top level.",
              )}
            </p>
            <p id="space-branch-keys" hidden>
              {t.t(
                "Press Enter to show or hide the spaces inside. Press Space to pick up, Up and Down Arrow to move, Space to drop, Escape to cancel. Before picking up, Left Arrow moves a nested space to the top level.",
              )}
            </p>
            <div role="alert" className="sr-only">
              {announcement}
            </div>
            <SiblingList
              api={api}
              parent={null}
              nodes={tree}
              id="space-root-list"
              className="block"
              render={(node, handle) => (
                <SpaceNode key={node.id} node={node} handle={handle} context={context} />
              )}
            />
          </>
        ) : (
          <div className="py-8 text-center">
            <div className="mb-4">
              <Icon
                icon={buildingOffice2Outline}
                className="w-12 h-12 text-foreground-muted mx-auto"
              />
            </div>
            <p className="text-foreground-muted mb-4">
              {t.t("No spaces yet. Add a single room, or nest spaces to map a larger venue.")}
            </p>
            {create}
          </div>
        )}
        {view === "layout" && preview !== null && (
          <VenuePathPreviews path={preview} t={t.t} n={t.n} />
        )}
      </TabShell>
      <AlertDialog
        open={doomed !== null}
        onOpenChange={(open) => (open ? undefined : setDoomed(null))}
      >
        <AlertDialogBackdrop className="fixed inset-0 z-40 bg-neutral-950/50" />
        <AlertDialogContent className="fixed left-1/2 top-1/3 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-border bg-bg-secondary p-0 shadow-(--shadow-elevated)">
          <div className="flex items-start gap-3 px-6 py-4">
            <span className="mt-0.5 flex-shrink-0 text-danger">
              <Icon icon={exclamationTriangleOutline} className="w-6 h-6" />
            </span>
            <div>
              <AlertDialogTitle className="font-semibold text-foreground">
                {t.t("Please confirm")}
              </AlertDialogTitle>
              <AlertDialogDescription className="mt-1 text-sm text-foreground-secondary text-pretty">
                {t.t("Delete this space and everything inside it?")}
              </AlertDialogDescription>
            </div>
          </div>
          <div className="flex justify-end gap-2 px-6 pb-4">
            <AlertDialogClose className="btn btn-secondary px-4 py-2 text-sm">
              {t.t("Cancel")}
            </AlertDialogClose>
            <AlertDialogClose
              className="btn btn-danger"
              onClick={() => {
                if (doomed) router.post(`${base}/${doomed.id}/do/delete`);
              }}
            >
              {t.t("Confirm")}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
}
