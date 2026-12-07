import { router } from "@inertiajs/react";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { useEffect, useRef, useState } from "react";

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
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";

type Node = {
  id: number;
  name: string;
  location: string;
  capacity: number | null;
  tracks: string[];
  acceptsChildren: boolean;
  undeletable: boolean;
  children: Node[];
};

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
      <div data-menu-panel hidden={!open} className="absolute right-0 z-10 mt-2">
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
  base: string;
  canCopy: boolean;
  noChildrenReason: string;
  onDelete: (node: Node) => void;
  t: T;
};

function SpaceNode({ node, context }: { node: Node; context: TreeContext }) {
  const { base, t } = context;
  const [expanded, setExpanded] = useState(true);
  const isLeaf = node.children.length === 0;
  const childrenId = `space-children-${node.id}`;
  return (
    <li role="listitem" className="block" data-space-node data-space-id={node.id}>
      <div className="group flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-bg-tertiary">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isLeaf ? (
            <button
              type="button"
              className="icon-btn icon-btn-clear cursor-grab touch-none text-foreground-muted"
              aria-label={fill(t.t("Reorder %(name)s"), { name: node.name })}
            >
              <Icon icon={bars3Outline} className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn icon-btn-clear cursor-grab touch-none text-foreground-muted"
              aria-expanded={expanded}
              aria-controls={childrenId}
              aria-label={fill(t.t("Reorder or toggle %(name)s"), { name: node.name })}
              onClick={() => setExpanded(!expanded)}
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
            {node.tracks.map((track) => (
              <span
                key={track}
                className="inline-flex items-center gap-1 rounded-full bg-bg-tertiary px-2 py-0.5 text-xs text-foreground-secondary"
              >
                <Icon icon={tagOutline} className="w-3 h-3" />
                {track}
              </span>
            ))}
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
        <ul
          id={childrenId}
          role="list"
          hidden={!expanded}
          className="relative ml-5 block pl-1 before:absolute before:inset-y-0 before:left-0 before:w-4 before:border-l before:border-border before:content-['']"
        >
          {node.children.map((child) => (
            <SpaceNode key={child.id} node={child} context={context} />
          ))}
        </ul>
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
}: {
  shell: ShellProps;
  chrome: Chrome;
  tree: Node[];
  noChildrenReason: string;
}) {
  const t = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/venues`;
  const [doomed, setDoomed] = useState<Node | null>(null);
  const create = (
    <a href={`${base}/create/`} className="btn btn-primary">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t.t("New top-level space")}</span>
    </a>
  );
  const tabs = [
    { key: "layout", href: `${base}/`, label: t.t("Physical layout"), active: true },
    {
      key: "programme",
      href: `${base}/?view=programme`,
      label: t.t("Programme order"),
      active: false,
    },
  ];
  const context: TreeContext = {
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
      subtitle={`${chrome.event.name} · ${t.t("Physical layout")}`}
      actions={create}
    >
      <TabShell tabs={tabs}>
        {tree.length > 0 ? (
          <ul id="space-root-list" role="list" className="block">
            {tree.map((node) => (
              <SpaceNode key={node.id} node={node} context={context} />
            ))}
          </ul>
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
      </TabShell>
      <AlertDialog
        open={doomed !== null}
        onOpenChange={(open) => (open ? undefined : setDoomed(null))}
      >
        <AlertDialogBackdrop className="fixed inset-0 z-40 bg-black/50" />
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
            <AlertDialogClose className="btn btn-secondary">{t.t("Cancel")}</AlertDialogClose>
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
