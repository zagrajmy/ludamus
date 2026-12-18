import { router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { EventMap } from "../generated/EventMap";
import type { MapFormEcho } from "../generated/MapFormEcho";
import type { MapTreeNode } from "../generated/MapTreeNode";
import type { VenueChoice } from "../generated/VenueChoice";
import type { Translate } from "../i18n";

import { Icon } from "../components/Icon";
import {
  arrowLeftMini,
  folderMini,
  mapOutline,
  mapPinMini,
  pencilSquareMini,
  plusMini,
  trashMini,
} from "../components/icons";
import { translator } from "../i18n";
import { DIALOG, INPUT, useConfirm, useUrlDialog } from "../layouts/Profile";
import { Shell, type ShellProps } from "../layouts/Shell";

type T = Translate["t"];

const FOOTER = "modal-footer flex justify-end gap-2 border-t border-border px-6 py-3";
const LABEL = "block text-sm font-medium text-foreground-secondary mb-1";

/** Posts a dialog's form as multipart through Inertia, every chosen page kept in order. */
const postMultipart = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const form = event.currentTarget;
  router.post(form.getAttribute("action") ?? "", new FormData(form), {
    preserveScroll: true,
  });
};

/** Django's `create_event_map_form` in a `<dialog>`: the name and the pages. */
function MapDialog({
  dialogKey,
  value,
  title,
  submit,
  action,
  name,
  required,
  echo,
  imageAccept,
  t,
}: {
  dialogKey: string;
  value: string;
  title: string;
  submit: string;
  action: string;
  name: string;
  required: boolean;
  echo: MapFormEcho | null;
  imageAccept: string;
  t: T;
}) {
  const dialog = useUrlDialog(dialogKey, value);
  const id = `${dialogKey}-${value}`;
  return (
    <dialog
      ref={dialog.ref}
      id={`${id}-modal`}
      className={DIALOG}
      aria-labelledby={`${id}-modal-title`}
      onClose={dialog.onClose}
    >
      <form
        method="post"
        action={`${action}?${dialogKey}=${value}`}
        encType="multipart/form-data"
        onSubmit={postMultipart}
      >
        <div className="px-6 pt-5 pb-4">
          <h3 id={`${id}-modal-title`} className="font-semibold text-foreground">
            {title}
          </h3>
          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor={`${id}_name`} className={LABEL}>
                {t("Name")}
              </label>
              <input
                id={`${id}_name`}
                name="name"
                type="text"
                required
                maxLength={255}
                defaultValue={echo?.name ?? name}
                aria-invalid={echo?.nameError ? true : undefined}
                aria-describedby={`${id}_name_help`}
                className={INPUT}
              />
              {echo?.nameError && <p className="mt-1 text-sm text-danger">{echo.nameError}</p>}
              <p id={`${id}_name_help`} className="mt-1 text-xs text-foreground-muted">
                {t("What the picture shows: a building, a floor, the whole site.")}
              </p>
            </div>
            <div>
              <label htmlFor={`${id}_image`} className={LABEL}>
                {t("Map pages")}
              </label>
              <input
                id={`${id}_image`}
                name="image[]"
                type="file"
                multiple
                required={required}
                accept={imageAccept}
                aria-invalid={echo?.imageError ? true : undefined}
                aria-describedby={`${id}_image_help`}
                className="block w-full text-sm text-foreground-secondary file:btn file:btn-secondary file:mr-3"
              />
              {echo?.imageError && <p className="mt-1 text-sm text-danger">{echo.imageError}</p>}
              <p id={`${id}_image_help`} className="mt-1 text-xs text-foreground-muted">
                {t(
                  "One picture, or several for a plan that comes with a legend. Max 8 MB each. JPG, PNG, WebP, or AVIF.",
                )}
              </p>
            </div>
          </div>
        </div>
        <div className={FOOTER}>
          <button type="button" className="btn btn-secondary" onClick={dialog.close}>
            {t("Cancel")}
          </button>
          <button type="submit" className="btn btn-primary">
            {submit}
          </button>
        </div>
      </form>
    </dialog>
  );
}

const descendants = (node: VenueChoice): number[] =>
  node.children.flatMap((child) => [child.id, ...descendants(child)]);

/** Django's `components/_checkbox-tree-node.html` with `checkbox-tree.ts`. */
function ChoiceNode({
  node,
  picked,
  setPicked,
  t,
}: {
  node: VenueChoice;
  picked: Set<number>;
  setPicked: (next: Set<number>) => void;
  t: T;
}) {
  const below = descendants(node);
  const allPicked = below.length > 0 && below.every((id) => picked.has(id));
  const toggle = (ids: number[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setPicked(next);
  };
  return (
    <li>
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 grow cursor-pointer items-center gap-2 rounded-md px-1 py-1 hover:bg-bg-tertiary">
          <input
            type="checkbox"
            name="spaces"
            value={node.id}
            checked={picked.has(node.id)}
            onChange={(event) => toggle([node.id], event.currentTarget.checked)}
            className="checkbox"
          />
          <span className="truncate text-sm text-foreground">{node.name}</span>
        </label>
        {node.children.length > 0 && (
          <button
            type="button"
            onClick={() => toggle(below, !allPicked)}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-foreground-muted hover:bg-bg-tertiary hover:text-foreground"
          >
            <span className="sr-only">{t("Venues under %(name)s:", { name: node.name })} </span>
            <span>{allPicked ? t("none") : t("all")}</span>
          </button>
        )}
      </div>
      {node.children.length > 0 && (
        <ul className="ml-3 flex flex-col gap-0.5 border-l border-border pl-2">
          {node.children.map((child) => (
            <ChoiceNode key={child.id} node={child} picked={picked} setPicked={setPicked} t={t} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Django's attach dialog: the event's venue tree as a checklist. */
function AttachDialog({
  map,
  action,
  venues,
  echo,
  t,
}: {
  map: EventMap;
  action: string;
  venues: VenueChoice[];
  echo: MapFormEcho | null;
  t: T;
}) {
  const value = String(map.id);
  const dialog = useUrlDialog("attach", value);
  const [picked, setPicked] = useState(() => new Set(echo?.spaceIds ?? map.spaceIds));
  const id = `attach-${map.id}`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(`${action}?attach=${value}`, { spaces: [...picked] }, { preserveScroll: true });
  };
  return (
    <dialog
      ref={dialog.ref}
      id={`${id}-modal`}
      className={DIALOG}
      aria-labelledby={`${id}-modal-title`}
      onClose={dialog.onClose}
    >
      <form method="post" action={`${action}?attach=${value}`} onSubmit={submit}>
        <div className="px-6 pt-5 pb-4">
          <h3 id={`${id}-modal-title`} className="font-semibold text-foreground">
            {t("Attach or detach venue")}
          </h3>
          {venues.length > 0 ? (
            <fieldset className="mt-4" aria-describedby={`${id}_help`}>
              <legend className={LABEL}>{t("Venues on this map")}</legend>
              <ul className="flex flex-col gap-0.5">
                {venues.map((node) => (
                  <ChoiceNode
                    key={node.id}
                    node={node}
                    picked={picked}
                    setPicked={setPicked}
                    t={t}
                  />
                ))}
              </ul>
              {echo?.spacesError && <p className="mt-1 text-sm text-danger">{echo.spacesError}</p>}
              <p id={`${id}_help`} className="mt-1 text-xs text-foreground-muted">
                {t("Each venue listed beside the map links to its sessions on the schedule.")}
              </p>
            </fieldset>
          ) : (
            <p className="mt-2 text-sm text-foreground-muted">
              {t(
                "No venues to attach yet. Add them in the panel under Venues, and the map will link to their sessions.",
              )}
            </p>
          )}
        </div>
        <div className={FOOTER}>
          <button type="button" className="btn btn-secondary" onClick={dialog.close}>
            {t("Cancel")}
          </button>
          <button type="submit" className="btn btn-primary px-4 py-2 text-sm">
            {t("Save venues")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Django's `event/_map_tree_node.html`: an attached venue links into the filtered schedule. */
function TreeNode({ node, scheduleUrl }: { node: MapTreeNode; scheduleUrl: string }) {
  return (
    <li>
      <span className="flex items-center gap-1.5 py-0.5">
        <Icon
          icon={node.children.length > 0 ? folderMini : mapPinMini}
          className="size-4 shrink-0 text-foreground-muted/70"
        />
        {node.attached ? (
          <a
            href={`${scheduleUrl}?space=${node.id}#schedule-region`}
            className="truncate font-medium text-foreground underline decoration-dotted underline-offset-4 hover:text-primary"
          >
            {node.name}
          </a>
        ) : (
          <span className="truncate text-foreground-muted">{node.name}</span>
        )}
      </span>
      {node.children.length > 0 && (
        <ul className="ml-2 flex flex-col gap-0.5 border-l border-border pl-3">
          {node.children.map((child) => (
            <TreeNode key={child.id} node={child} scheduleUrl={scheduleUrl} />
          ))}
        </ul>
      )}
    </li>
  );
}

type Editing = {
  mapsUrl: string;
  venues: VenueChoice[];
  imageAccept: string;
  echo: MapFormEcho | null;
  onDelete: (map: EventMap) => void;
};

/** Django's `event/_map_card.html`; `editing` is there for the event's organizers. */
function MapCard({
  map,
  first,
  scheduleUrl,
  editing,
  t,
}: {
  map: EventMap;
  first: boolean;
  scheduleUrl: string;
  editing: Editing | null;
  t: T;
}) {
  return (
    <>
      <section
        id={`map-${map.id}`}
        className="scroll-mt-24"
        aria-labelledby={`map-${map.id}-title`}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id={`map-${map.id}-title`} className="text-xl font-bold text-foreground">
            {map.name}
          </h2>
          {editing && (
            <div className="flex shrink-0 items-center gap-1">
              <a
                href={`${editing.mapsUrl}?edit-map=${map.id}`}
                className="icon-btn"
                aria-controls={`edit-map-${map.id}-modal`}
                aria-haspopup="dialog"
              >
                <Icon icon={pencilSquareMini} className="size-4" />
                <span className="sr-only">{t("Edit %(name)s", { name: map.name })}</span>
              </a>
              <button type="button" className="icon-btn" onClick={() => editing.onDelete(map)}>
                <Icon icon={trashMini} className="size-4" />
                <span className="sr-only">{t("Delete %(name)s", { name: map.name })}</span>
              </button>
            </div>
          )}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-6">
          <div className="flex min-w-0 flex-wrap gap-4 self-start max-sm:breakout">
            {map.pages.map((page, index) => {
              const alt =
                map.pages.length > 1
                  ? t("%(name)s, page %(number)s", {
                      name: map.name,
                      number: index + 1,
                    })
                  : map.name;
              return (
                <a
                  key={page}
                  href={`/media/${page}`}
                  target="_blank"
                  rel="noopener"
                  className="block min-w-64 grow basis-80 overflow-hidden bg-bg-secondary sm:rounded-3xl sm:shadow-(--shadow-elevated)"
                >
                  <img
                    src={`/media/${page}`}
                    alt={alt}
                    loading={first && index === 0 ? "eager" : "lazy"}
                    className="w-full h-auto"
                  />
                </a>
              );
            })}
          </div>
          {(map.tree.length > 0 || editing) && (
            <nav
              className="min-w-0 text-sm"
              aria-label={t("Venues on %(name)s", { name: map.name })}
            >
              {map.tree.length > 0 && (
                <ul className="flex flex-col gap-0.5">
                  {map.tree.map((node) => (
                    <TreeNode key={node.id} node={node} scheduleUrl={scheduleUrl} />
                  ))}
                </ul>
              )}
              {editing && (
                <a
                  href={`${editing.mapsUrl}?attach=${map.id}`}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-medium text-foreground-muted hover:bg-bg-tertiary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  aria-controls={`attach-${map.id}-modal`}
                  aria-haspopup="dialog"
                >
                  {t("Attach or detach venue")}
                  <Icon icon={plusMini} className="size-4" />
                </a>
              )}
            </nav>
          )}
        </div>
      </section>
      {editing && (
        <>
          <MapDialog
            dialogKey="edit-map"
            value={String(map.id)}
            title={t("Edit map")}
            submit={t("Save map")}
            action={`${editing.mapsUrl}${map.id}/do/edit`}
            name={map.name}
            required={false}
            echo={editing.echo}
            imageAccept={editing.imageAccept}
            t={t}
          />
          <AttachDialog
            map={map}
            action={`${editing.mapsUrl}${map.id}/do/attach`}
            venues={editing.venues}
            echo={editing.echo}
            t={t}
          />
        </>
      )}
    </>
  );
}

/** Django's `event/maps.html`. */
export default function EventMaps({
  shell,
  eventName,
  eventSlug,
  maps,
  canEdit,
  venues,
  imageAccept,
  echo,
}: {
  shell: ShellProps;
  eventName: string;
  eventSlug: string;
  maps: EventMap[];
  canEdit: boolean;
  venues: VenueChoice[];
  imageAccept: string;
  echo: MapFormEcho | null;
}) {
  const { t } = translator(shell.locale);
  const scheduleUrl = `/event/${eventSlug}/`;
  const mapsUrl = `${scheduleUrl}maps/`;
  const confirm = useConfirm();
  const editing: Editing | null = canEdit
    ? {
        mapsUrl,
        venues,
        imageAccept,
        echo,
        onDelete: (map) =>
          confirm.ask({
            action: `${mapsUrl}${map.id}/do/delete`,
            message: t("Delete this map? Sessions will stop linking to it."),
            confirm: t("Confirm"),
          }),
      }
    : null;
  // NOTE: the path is spelled out: a refused post renders this page at the action's
  // address, and a bare "?add-map=1" would then resolve against that path.
  const addLink = (extra: string) => (
    <a
      href={`${mapsUrl}?add-map=1`}
      className={`btn btn-primary px-4 py-2 text-sm ${extra}`}
      aria-controls="add-map-1-modal"
      aria-haspopup="dialog"
    >
      <Icon icon={plusMini} className="size-4" />
      {t("Add map")}
    </a>
  );
  return (
    <Shell shell={shell}>
      <div className="relative mb-6 sm:mb-8">
        <a
          href={scheduleUrl}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground-muted hover:text-foreground"
        >
          <Icon icon={arrowLeftMini} className="size-4" />
          {eventName}
        </a>
        <div className="mt-2 flex items-center justify-between gap-4">
          <h1 className="text-3xl sm:text-4xl font-bold text-foreground">{t("Maps")}</h1>
          {canEdit && addLink("shrink-0")}
        </div>
      </div>
      {maps.length > 0 ? (
        <div className="relative flex flex-col gap-10 sm:gap-14">
          {maps.map((map, index) => (
            <MapCard
              key={map.id}
              map={map}
              first={index === 0}
              scheduleUrl={scheduleUrl}
              editing={editing}
              t={t}
            />
          ))}
        </div>
      ) : (
        <div className="relative rounded-3xl bg-bg-secondary shadow-(--shadow-elevated) p-8 text-center">
          <div className="mb-4">
            <Icon icon={mapOutline} className="w-12 h-12 text-foreground-muted mx-auto" />
          </div>
          {canEdit ? (
            <>
              <p className="text-foreground-muted mb-4">
                {t(
                  "No maps yet. Upload a site plan or a floor plan so participants can find their rooms.",
                )}
              </p>
              {addLink("")}
            </>
          ) : (
            <>
              <p className="text-foreground-muted mb-4">
                {t("The organizers haven't added any maps yet.")}
              </p>
              <a href={scheduleUrl} className="btn btn-secondary px-4 py-2 text-sm">
                {t("Back to the program")}
              </a>
            </>
          )}
        </div>
      )}
      {canEdit && (
        <MapDialog
          dialogKey="add-map"
          value="1"
          title={t("Add map")}
          submit={t("Add map")}
          action={`${mapsUrl}do/add`}
          name=""
          required
          echo={echo}
          imageAccept={imageAccept}
          t={t}
        />
      )}
      {confirm.dialog}
    </Shell>
  );
}
