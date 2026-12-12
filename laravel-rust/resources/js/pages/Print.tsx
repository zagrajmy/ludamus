import { type ReactNode, useEffect } from "react";

import type { PrintControls } from "../generated/PrintControls";
import type { PrintDocument } from "../generated/PrintDocument";
import type { PrintHeader } from "../generated/PrintHeader";
import type { SheetNumber as Sheet } from "../generated/SheetNumber";
import type { TimetableSheet } from "../generated/TimetableSheet";

import { Icon } from "../components/Icon";
import { printerMini } from "../components/icons";
import { useT } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

type Props = {
  shell: ShellProps;
  controls: PrintControls;
  header: PrintHeader;
  document: PrintDocument;
};

/** Django's `print.html` sheet: one A4 page on screen and on paper. */
const SHEET =
  "relative box-border shrink-0 snap-start w-[210mm] max-w-full min-h-[297mm] rounded-sm bg-white p-[14mm] font-sans text-[10pt] text-neutral-900 shadow-[0_1px_10px_rgba(0,0,0,0.18)] [&_a]:text-inherit print:m-0 print:max-w-none print:min-h-0 print:w-auto print:rounded-none print:p-[14mm] print:shadow-none print:[print-color-adjust:exact] print:break-after-page last:print:break-after-auto";

const LABEL = "text-sm font-semibold text-foreground-secondary";
const FIELD =
  "w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm text-foreground";
const NAV_LINK =
  "block rounded-md px-2 py-1.5 text-foreground-muted no-underline hover:bg-background";

const PAGE_RULES =
  "@page{size:A4;margin:0}@media print{html,body{height:auto!important;overflow:visible!important}}";

type Control = HTMLInputElement | HTMLSelectElement;

const controlValue = (control: Control): string =>
  control instanceof HTMLInputElement && control.type === "checkbox"
    ? control.checked
      ? control.value
      : ""
    : control.value;

/** Django's `print-controls.ts`: a control rewrites its own query parameter and reloads. */
const apply = (control: Control): void => {
  const params = new URLSearchParams(globalThis.location.search);
  const value = controlValue(control);
  if (value) {
    params.set(control.name, value);
  } else {
    params.delete(control.name);
  }
  globalThis.location.search = params.toString();
};

const editedBeforeLoad = (control: Control): boolean =>
  control instanceof HTMLSelectElement
    ? [...control.options].some((option) => option.selected !== option.defaultSelected)
    : control.type === "checkbox"
      ? control.checked !== control.defaultChecked
      : control.value !== control.defaultValue;

function usePrintControls() {
  useEffect(() => {
    const controls = document.getElementById("print-controls");
    const onChange = (event: Event) => {
      const control = event.target;
      if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) return;
      if (!control.name) return;
      apply(control);
    };
    controls?.addEventListener("change", onChange);
    // A control changed before hydration fired its change event into the void: apply the
    // first such edit now (applying one navigates, which re-renders everything anyway).
    for (const control of controls?.querySelectorAll<Control>("select[name], input[name]") ?? []) {
      if (editedBeforeLoad(control)) {
        apply(control);
        break;
      }
    }
    return () => controls?.removeEventListener("change", onChange);
  }, []);
}

function SheetNumber({ sheet, variant }: { sheet: Sheet; variant?: "nav" | "aside" }) {
  const { t } = useT();
  if (sheet.count <= 1) {
    return null;
  }
  const className =
    variant === "nav"
      ? "block text-xs"
      : variant === "aside"
        ? "float-right text-[9pt] font-normal"
        : "block text-[9pt] font-normal";
  return (
    <span className={className}>
      {t("Sheet %(sheet)s of %(total)s", { sheet: sheet.index, total: sheet.count })}
    </span>
  );
}

function SheetHeader({
  header,
  scopeName,
  fullScheduleLabel,
}: {
  header: PrintHeader;
  scopeName?: string | null;
  fullScheduleLabel: boolean;
}) {
  const { t } = useT();
  return (
    <header className="flex items-start justify-between gap-[6mm] border-b-[1pt] border-neutral-900 pb-[2.5mm] mb-[4mm]">
      <div>
        {header.logo && (
          <img
            className="h-auto w-auto max-h-[14mm] max-w-[44mm] object-contain"
            src={header.logo}
            alt={header.eventName}
            width={240}
            height={80}
          />
        )}
        <div className="text-[14pt] font-bold">{header.eventName}</div>
        <div className="mt-[0.5mm] text-[8pt] text-neutral-500">{header.dates}</div>
        {scopeName && <div className="mt-[0.5mm] text-[10pt] font-semibold">{scopeName}</div>}
      </div>
      <div
        className="shrink-0 text-center [&_svg]:h-[19mm] [&_svg]:w-[19mm]"
        role="img"
        aria-label={t("QR code linking to the full schedule")}
      >
        {fullScheduleLabel && (
          <div className="mb-[0.5mm] text-[7pt] font-semibold tracking-wide">
            {t("Full schedule")}
          </div>
        )}
        <div dangerouslySetInnerHTML={{ __html: header.qrSvg }} />
      </div>
    </header>
  );
}

function Select({
  id,
  name,
  label,
  value,
  children,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className={LABEL} htmlFor={id}>
        {label}
      </label>
      <select id={id} name={name} defaultValue={value} className={FIELD}>
        {children}
      </select>
    </div>
  );
}

function Controls({ controls }: { controls: PrintControls }) {
  const { t } = useT();
  return (
    // Not a form: each control rewrites its own query parameter and reloads, so there is
    // nothing to submit or apply.
    <div id="print-controls" className="flex flex-col gap-4">
      <Select id="id_material" name="material" label={t("Printable")} value={controls.material}>
        {controls.materials.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {controls.scopes.length > 0 && (
        <Select id="scope-select" name="scope" label={t("Scope")} value={controls.selectedScope}>
          <option value="">{t("Whole event")}</option>
          {controls.scopes.map((scope) => (
            <option key={scope.id} value={String(scope.id)}>
              {scope.name}
            </option>
          ))}
        </Select>
      )}
      {controls.tracks.length > 0 && (
        <Select id="id_track" name="track" label={t("Track")} value={controls.selectedTrack}>
          {controls.tracks.map((track) => (
            <option key={track.slug} value={track.slug}>
              {track.name}
            </option>
          ))}
        </Select>
      )}
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="id_descriptions"
          name="descriptions"
          value="1"
          defaultChecked={controls.descriptions}
          className="size-4 rounded border-border"
        />
        <label htmlFor="id_descriptions" className="text-sm text-foreground">
          {t("With descriptions")}
        </label>
      </div>
      {controls.showRange && (
        <>
          <div className="flex flex-col gap-1">
            <label className={LABEL} htmlFor="id_start">
              {t("Start")}
            </label>
            <input
              type="datetime-local"
              id="id_start"
              name="start"
              defaultValue={controls.rangeStart}
              className={FIELD}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className={LABEL} htmlFor="id_hours">
              {t("Hours")}
            </label>
            <input
              type="number"
              id="id_hours"
              name="hours"
              min={1}
              max={72}
              defaultValue={controls.rangeHours ?? ""}
              placeholder={t("until event end")}
              className={FIELD}
            />
          </div>
        </>
      )}
      <div className="grid gap-2">
        <button
          type="button"
          className="btn btn-primary inline-flex items-center justify-center gap-2"
          onClick={() => globalThis.print()}
        >
          <Icon icon={printerMini} className="size-5" />
          {t("Print")}
        </button>
      </div>
    </div>
  );
}

function Contents({ document }: { document: PrintDocument }) {
  const { t } = useT();
  const none = <span className="px-2 py-1.5 text-foreground-muted">{t("No pages")}</span>;
  switch (document.kind) {
    case "timetable":
      return document.pages.length === 0
        ? none
        : document.pages.map((page, index) => (
            <a key={index} className={NAV_LINK} href={`#timetable-day-${index + 1}`}>
              {page.day}
              {page.spaceRangeName && <span className="block text-xs">{page.spaceRangeName}</span>}
              <SheetNumber sheet={page.sheet} variant="nav" />
            </a>
          ));
    case "areaSchedule":
      return document.spaces.map(
        (space, index) =>
          space.sessions.length > 0 && (
            <a key={index} className={NAV_LINK} href={`#area-space-${index + 1}`}>
              {space.spaceName}
            </a>
          ),
      );
    case "doorCards":
      return document.cards.length === 0
        ? none
        : document.cards.map((card, index) => (
            <a key={index} className={NAV_LINK} href={`#door-card-${index + 1}`}>
              {card.spaceName}
              <span className="block text-xs">{card.day}</span>
              <SheetNumber sheet={card.sheet} variant="nav" />
            </a>
          ));
    case "sessionList":
      return document.pages.length === 0
        ? none
        : document.pages.map((page, index) => (
            <a key={index} className={NAV_LINK} href={`#session-list-day-${index + 1}`}>
              {page.day}
              <SheetNumber sheet={page.sheet} variant="nav" />
            </a>
          ));
  }
}

/** Django's nonced per-sheet `<style>`: tiles are placed by their data attributes. */
function gridRules(id: string, page: TimetableSheet): string {
  const unique = (values: number[]) => [...new Set(values)].sort((left, right) => left - right);
  const scope = `#${id}`;
  return [
    `${scope} .timetable-grid{grid-template-columns:14mm repeat(${page.spaceNames.length},minmax(0,1fr));grid-template-rows:auto${page.rows
      .map((row) => ` minmax(calc(8mm * ${row.minutes} / 60),auto)`)
      .join("")}}`,
    ...page.spaceNames.map(
      (_, index) => `${scope} [data-col="${index + 1}"]{grid-column:${index + 2}}`,
    ),
    ...page.rows.map(
      (_, index) => `${scope} [data-row="${index + 1}"]{grid-row-start:${index + 2}}`,
    ),
    ...unique(page.tiles.map((tile) => tile.span)).map(
      (span) => `${scope} [data-span="${span}"]{grid-row-end:span ${span}}`,
    ),
    ...unique(page.tiles.map((tile) => tile.lanes)).map(
      (lanes) =>
        `${scope} [data-tile-lanes="${lanes}"]{width:calc(100% / ${lanes});justify-self:start}`,
    ),
    ...unique(page.tiles.map((tile) => tile.lane)).map(
      (lane) => `${scope} [data-tile-lane="${lane}"]{transform:translateX(calc(${lane} * 100%))}`,
    ),
  ].join("\n");
}

function TimetablePage({
  page,
  number,
  header,
  scopeName,
  unscoped,
}: {
  page: TimetableSheet;
  number: number;
  header: PrintHeader;
  scopeName: string | null;
  unscoped: boolean;
}) {
  const { t } = useT();
  const id = `timetable-day-${number}`;
  return (
    <section className={SHEET} id={id} role="group" aria-labelledby={`${id}-heading`}>
      <SheetHeader header={header} scopeName={scopeName} fullScheduleLabel={!unscoped} />
      <h2 id={`${id}-heading`} className="m-0 mb-[2mm] text-[12pt]">
        {page.day}
        {page.spaceRangeName && (
          <span className="block text-[9pt] font-normal">{page.spaceRangeName}</span>
        )}
        <SheetNumber sheet={page.sheet} />
      </h2>
      <style>{gridRules(id, page)}</style>
      {/* A visual layout, not a data table: the heading names the day and every tile its time. */}
      <div className="timetable-grid grid border-t border-l border-neutral-900 text-[7pt]">
        <div className="row-start-1 col-start-1 border-b-2 border-r border-neutral-900 p-[1mm] font-bold">
          {t("Time")}
        </div>
        {page.spaceNames.map((name, index) => (
          <div
            key={index}
            className="row-start-1 border-b-2 border-r border-neutral-900 p-[1mm] font-bold"
            data-col={index + 1}
          >
            {name ?? t("No space")}
          </div>
        ))}
        {page.rows.map((row, rowIndex) => [
          <div
            key={`time-${rowIndex}`}
            className="col-start-1 border-b border-r border-neutral-300 p-[1mm] tabular-nums text-neutral-700"
            data-row={rowIndex + 1}
          >
            {row.time}
          </div>,
          ...page.spaceNames.map((_, colIndex) => (
            <div
              key={`cell-${rowIndex}-${colIndex}`}
              className="border-b border-r border-neutral-300"
              data-row={rowIndex + 1}
              data-col={colIndex + 1}
            />
          )),
        ])}
        {page.tiles.map((tile, index) => (
          <article
            key={index}
            className="m-[0.5mm] min-w-0 rounded-sm border border-neutral-900 bg-white p-[1mm]"
            aria-label={tile.title}
            data-tile=""
            data-col={tile.col}
            data-row={tile.row}
            data-span={tile.span}
            data-tile-lane={tile.lane}
            data-tile-lanes={tile.lanes}
          >
            <strong className="wrap-anywhere">{tile.title}</strong>
            {tile.presenter && <div className="text-neutral-700">{tile.presenter}</div>}
            <div className="tabular-nums text-neutral-500">{tile.time}</div>
          </article>
        ))}
      </div>
    </section>
  );
}

function Empty({ header, children }: { header: PrintHeader; children: ReactNode }) {
  return (
    <section className={SHEET}>
      <SheetHeader header={header} fullScheduleLabel />
      {children}
    </section>
  );
}

function Sheets({
  document,
  header,
  descriptions,
}: {
  document: PrintDocument;
  header: PrintHeader;
  descriptions: boolean;
}) {
  const { t, tc } = useT();
  const empty = (text: string) => <p className="italic text-neutral-500">{text}</p>;
  switch (document.kind) {
    case "timetable":
      if (document.pages.length === 0) {
        return (
          <section className={SHEET}>
            <SheetHeader header={header} scopeName={document.scopeName} fullScheduleLabel />
            {empty(t("No sessions scheduled yet."))}
          </section>
        );
      }
      return document.pages.map((page, index) => (
        <TimetablePage
          key={index}
          page={page}
          number={index + 1}
          header={header}
          scopeName={document.scopeName}
          unscoped={document.unscoped}
        />
      ));
    case "doorCards":
      if (document.cards.length === 0) {
        return (
          <section className={SHEET}>
            <SheetHeader header={header} scopeName={document.scopeName} fullScheduleLabel />
            {empty(t("No rooms to print."))}
          </section>
        );
      }
      // One A4 page per card: a card hangs on a door for one day, or a numbered run of them.
      return document.cards.map((card, index) => {
        const id = `door-card-${index + 1}`;
        return (
          <section
            key={index}
            className={SHEET}
            id={id}
            role="group"
            aria-labelledby={`${id}-room ${id}-day`}
          >
            <SheetHeader header={header} scopeName={document.scopeName} fullScheduleLabel />
            <h2 id={`${id}-room`} className="m-0 mb-[1mm] text-[26pt]">
              {card.spaceName}
            </h2>
            {card.capacity ? (
              <p className="m-0 mb-[1mm] text-neutral-500">
                {t("Capacity")}: {card.capacity}
              </p>
            ) : null}
            <h3
              id={`${id}-day`}
              className="m-0 mt-[5mm] mb-[2mm] border-b-[0.5pt] border-neutral-300 text-[12pt]"
            >
              {card.day}
              <SheetNumber sheet={card.sheet} variant="aside" />
            </h3>
            <table className="w-full border-collapse">
              <thead className="sr-only">
                <tr>
                  <th scope="col">{t("Time")}</th>
                  <th scope="col">{tc("table column", "Session")}</th>
                </tr>
              </thead>
              <tbody>
                {card.entries.map((entry, entryIndex) => (
                  <tr key={entryIndex} className="border-b-[0.5pt] border-neutral-200">
                    <td className="w-[28mm] whitespace-nowrap py-[2mm] pr-[3mm] align-top tabular-nums">
                      {entry.time}{" "}
                    </td>
                    <td className="py-[2mm] align-top">
                      <strong>{entry.title}</strong>
                      {entry.presenter && <div className="text-neutral-500">{entry.presenter}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      });
    case "areaSchedule":
      return document.spaces.map(
        (space, index) =>
          space.sessions.length > 0 && (
            <section key={index} className={SHEET} id={`area-space-${index + 1}`}>
              <SheetHeader header={header} scopeName={document.scopeName} fullScheduleLabel />
              <h2 className="m-0 mb-[3mm] text-[14pt]">{t("Program details")}</h2>
              <p className="mb-[4mm] text-[9pt] text-neutral-500">{document.range}</p>
              <div>
                <h3 className="m-0 mb-[2mm] border-b border-neutral-300 text-[13pt]">
                  {space.spaceName}
                  {space.capacity ? (
                    <>
                      {" "}
                      <span className="text-[9pt] font-normal text-neutral-500">
                        ({t("capacity")}: {space.capacity})
                      </span>
                    </>
                  ) : null}
                </h3>
                {space.sessions.map((session, sessionIndex) => (
                  <div key={sessionIndex} className="mb-[4mm] break-inside-avoid">
                    <div className="text-[9pt] tabular-nums text-neutral-500">{session.time}</div>
                    <div className="text-[11pt] font-bold">{session.title}</div>
                    {session.presenter && (
                      <div className="text-neutral-500">{session.presenter}</div>
                    )}
                    {session.description && (
                      <div className="mt-[1mm] whitespace-pre-wrap">{session.description}</div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ),
      );
    case "sessionList":
      if (document.pages.length === 0) {
        return (
          <Empty header={header}>
            <h2 className="m-0 mb-[3mm] text-[14pt]">{t("Program")}</h2>
            {empty(t("No sessions scheduled yet."))}
          </Empty>
        );
      }
      // One sheet per day, or a numbered run of sheets for a busy one.
      return document.pages.map((page, index) => {
        const id = `session-list-day-${index + 1}`;
        return (
          <section
            key={index}
            className={SHEET}
            id={id}
            role="group"
            aria-labelledby={`${id}-heading`}
          >
            <SheetHeader header={header} fullScheduleLabel />
            <h2 id={`${id}-heading`} className="m-0 mb-[3mm] text-[14pt]">
              {page.day}
              <SheetNumber sheet={page.sheet} />
            </h2>
            <table className="w-full border-collapse">
              <thead className="sr-only">
                <tr>
                  <th scope="col">{t("Time")}</th>
                  <th scope="col">{tc("table column", "Session")}</th>
                  <th scope="col">{t("Room")}</th>
                </tr>
              </thead>
              <tbody>
                {page.sessions.map((session, sessionIndex) => (
                  <tr
                    key={sessionIndex}
                    className="break-inside-avoid border-b-[0.5pt] border-neutral-200"
                  >
                    <td className="w-[24mm] whitespace-nowrap py-[1.5mm] pr-[3mm] align-top tabular-nums">
                      {session.time}{" "}
                    </td>
                    <td className="py-[1.5mm] pr-[3mm] align-top">
                      <strong>{session.title}</strong>
                      {session.presenter && (
                        <div className="text-neutral-500">{session.presenter}</div>
                      )}
                      {descriptions && session.description && (
                        <div className="mt-[1mm] whitespace-pre-wrap text-[9pt]">
                          {session.description}
                        </div>
                      )}{" "}
                    </td>
                    <td className="w-[36mm] py-[1.5mm] align-top text-neutral-700">
                      {session.spaceName}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      });
  }
}

/** Django's `event/print.html`: the controls beside a sideways run of A4 sheets. */
export default function Print({ shell, controls, header, document }: Props) {
  usePrintControls();
  return (
    <Shell shell={shell} main={null}>
      <style>{PAGE_RULES}</style>
      <main className="grow w-full print:m-0 print:p-0">
        <PrintBody shell={shell} controls={controls} header={header} document={document} />
      </main>
    </Shell>
  );
}

function PrintBody({ controls, header, document }: Props) {
  const { t } = useT();
  return (
    <div className="grid w-full grid-cols-[minmax(260px,320px)_minmax(0,1fr)] max-[900px]:grid-cols-1 print:block">
      <aside className="sticky top-4 max-h-[calc(100vh-32px)] self-start overflow-auto border-r border-border bg-bg-secondary p-4 shadow-sm max-[900px]:static max-[900px]:max-h-none max-[900px]:border-r-0 max-[900px]:border-b print:hidden">
        <Controls controls={controls} />
        <nav className="mt-4" aria-label={t("Table of contents")}>
          <div className={LABEL}>{t("Table of contents")}</div>
          <div className="mt-2 grid gap-1 text-sm max-[900px]:max-h-56 max-[900px]:overflow-auto">
            <Contents document={document} />
          </div>
        </nav>
      </aside>
      <div className="min-w-0 overflow-hidden print:block print:overflow-visible">
        {/* tabindex: the sheets scroll sideways and hold nothing focusable, so the region
            itself is the keyboard's pan handle. */}
        <div
          role="region"
          aria-label={t("Print preview")}
          tabIndex={0}
          className="flex flex-row items-start gap-[8mm] overflow-x-auto overflow-y-hidden overscroll-x-contain pb-[12mm] scroll-pl-px snap-x snap-mandatory print:block print:overflow-visible print:pb-0"
        >
          <Sheets document={document} header={header} descriptions={controls.descriptions} />
        </div>
      </div>
    </div>
  );
}
