import { memo, useEffect, useRef } from "react";

import { Icon } from "../components/Icon";
import { checkMini, chevronUpDownMini, xMarkMini } from "../components/icons";
import { useT } from "../i18n";

export type TesseraOption = {
  value: string;
  label: string;
  selected?: boolean;
  disabled?: boolean;
};

const CHECK_PATH = checkMini.paths[0]?.d ?? "";
const X_MARK_PATH = xMarkMini.paths[0]?.d ?? "";

const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const svg = (path: string, className: string, rule = "") =>
  `<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" class="${className}"><path${rule} d="${path}"></path></svg>`;

/**
 * Django's `components/combobox-chips.html` with scripting on: UI SDK's `ui-combobox`, which
 * Django's `combobox-chips.ts` names in our words. Markup, because the element rewrites what is
 * inside it; React draws it once and never looks in again.
 */
const chipsMarkup = ({
  id,
  name,
  options,
  t,
}: {
  id: string;
  name: string;
  options: TesseraOption[];
  t: (msgid: string) => string;
}) => {
  const chosen = options.filter((option) => option.selected).map((option) => escape(option.value));
  const items = options
    .map(
      (option) =>
        `<ui-combobox-item value="${escape(option.value)}" label="${escape(option.label)}"${option.disabled ? " disabled" : ""} class="group flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-foreground data-[highlighted]:bg-bg-tertiary data-[selected]:font-semibold data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50"><span class="grow truncate">${escape(option.label)}</span><ui-combobox-item-indicator keep-mounted class="opacity-0 data-[selected]:opacity-100">${svg(CHECK_PATH, "size-4 text-primary", ' fill-rule="evenodd" clip-rule="evenodd"')}</ui-combobox-item-indicator></ui-combobox-item>`,
    )
    .join("");
  return `<ui-combobox multiple auto-highlight class="relative block" name="${escape(name)}" default-value="${chosen.join(",")}" data-combobox-chips data-results-label="${escape(t("Results"))}" data-removed-label="${escape(t("Removed: {label}"))}" data-remove-label="${escape(t("Remove: {label}"))}"><ui-combobox-chips class="flex w-full flex-wrap items-center gap-1.5 rounded-lg border border-border bg-bg-secondary px-2 py-1.5 has-[input:focus-visible]:border-border-focus has-[input:focus-visible]:shadow-[0_0_0_2px_var(--color-background),0_0_0_4px_var(--color-primary)] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50"><ui-combobox-input class="contents"><input type="text" id="${escape(id)}" placeholder="${escape(t("Search…"))}" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="none" class="min-w-24 grow border-0 bg-transparent px-1 py-0.5 text-base text-foreground placeholder:text-foreground-muted focus:ring-0 focus-visible:shadow-none! sm:text-sm"></ui-combobox-input></ui-combobox-chips><ui-combobox-content hidden side-offset="4" class="z-40 w-(--anchor-width) overflow-hidden rounded-xl border border-border bg-bg-secondary shadow-xl"><ui-combobox-empty class="block px-3 py-2 text-sm text-foreground-muted empty:hidden">${escape(t("Nothing matches your search."))}</ui-combobox-empty><ui-combobox-list class="block max-h-56 overflow-y-auto py-1">${items}</ui-combobox-list></ui-combobox-content><template><ui-combobox-chip class="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-bg-tertiary py-0.5 pl-2 pr-1 text-sm text-foreground"><ui-combobox-chip-remove class="contents"><button type="button" class="grid size-5 shrink-0 place-items-center rounded text-foreground-muted hover:bg-bg-secondary hover:text-foreground">${svg(X_MARK_PATH, "size-3.5")}</button></ui-combobox-chip-remove></ui-combobox-chip></template></ui-combobox>`;
};

/**
 * `{% tessera_combobox multiple=True chips=True %}`: each pick a removable chip beside the input,
 * for a form field whose picks have no other home on the page. Django's `combobox-chips.ts` wires
 * every chips combobox when it first loads and each one an `htmx:load` names after that.
 */
const TesseraChips = memo(function TesseraChips({
  id,
  name,
  options,
}: {
  id: string;
  name: string;
  options: TesseraOption[];
}) {
  const { t } = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void import("@client/combobox-chips").then(() =>
      ref.current?.dispatchEvent(new CustomEvent("htmx:load", { bubbles: true })),
    );
  }, []);
  return (
    <div ref={ref} dangerouslySetInnerHTML={{ __html: chipsMarkup({ id, name, options, t }) }} />
  );
});

// The row Django's `combobox.ts` clones per option. A string, because a <template>'s
// content is only parsed from markup; React would put elements beside it instead.
const OPTION_ROW = `<li role="option" class="group flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-foreground data-[active]:bg-bg-tertiary data-[chosen]:font-semibold"><span data-combobox-option-label class="grow truncate"></span><svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor" aria-hidden="true" class="shrink-0 size-4 text-primary opacity-0 group-data-[chosen]:opacity-100"><path fill-rule="evenodd" clip-rule="evenodd" d="${CHECK_PATH}"></path></svg></li>`;

/** Django's `tessera_combobox` `_read_options`: what the browser gets instead of the markup. */
const payload = (options: TesseraOption[], multiple: boolean) => {
  const chosen = options.filter((option) => option.selected);
  const selected = multiple
    ? chosen
    : chosen.slice(0, 1).concat(chosen.length > 0 ? [] : options.slice(0, 1));
  return JSON.stringify({
    disabled: false,
    rows: options
      .filter((option) => !option.disabled)
      .map((option) => [option.value, option.label]),
    selected: selected.map(({ value, label, disabled = false }) => ({ value, label, disabled })),
  }).replaceAll("<", "\\u003C");
};

/** Django's `{% tessera_combobox %}`: the chips look for a multiple one that asks for it. */
export const TesseraCombobox = memo(function TesseraCombobox({
  chips = false,
  ...props
}: {
  id: string;
  name: string;
  options: TesseraOption[];
  multiple?: boolean;
  chips?: boolean;
}) {
  return chips && props.multiple ? <TesseraChips {...props} /> : <TesseraSelect {...props} />;
});

/**
 * Django's `components/combobox.html`, upgraded by Django's own `combobox.ts`: a native select
 * until script runs, then the APG combobox. Drawn once and never redrawn, because the script
 * rewrites what is inside.
 */
function TesseraSelect({
  id,
  name,
  options,
  multiple = false,
}: {
  id: string;
  name: string;
  options: TesseraOption[];
  multiple?: boolean;
}) {
  const { t } = useT();
  useEffect(() => {
    void import("@client/combobox").then(({ wireComboboxes }) => wireComboboxes());
  }, []);
  const selected = options.filter((option) => option.selected).map((option) => option.value);
  return (
    <div className="relative" data-combobox data-combobox-multiple={multiple ? "" : undefined}>
      <noscript data-combobox-source>
        <select
          id={id}
          name={name}
          multiple={multiple}
          defaultValue={multiple ? selected : selected[0]}
          className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
      </noscript>
      <script
        id={`${id}-options`}
        type="application/json"
        dangerouslySetInnerHTML={{ __html: payload(options, multiple) }}
      />
      <input type="hidden" id={id} data-combobox-name={name} data-combobox-value />
      <div data-combobox-shell hidden data-results-label={t("Results")}>
        <input
          type="text"
          id={`${id}-input`}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="false"
          placeholder={t("Search…")}
          autoComplete="off"
          spellCheck="false"
          autoCorrect="off"
          autoCapitalize="none"
          data-combobox-input
          className="w-full px-3 py-2 pr-9 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("Show options")}
          aria-expanded="false"
          data-combobox-toggle
          className="absolute inset-y-0 right-0 flex items-center px-2.5 text-foreground-muted"
        >
          <Icon icon={chevronUpDownMini} className="size-4" />
        </button>
        <div
          data-combobox-popup
          popover="manual"
          hidden
          className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-border bg-bg-secondary shadow-xl"
        >
          <div data-combobox-scroller className="max-h-56 overflow-y-auto">
            <ul
              id={`${id}-listbox`}
              role="listbox"
              aria-multiselectable={multiple ? "true" : undefined}
              data-combobox-listbox
              className="py-1"
            />
          </div>
          <p
            aria-hidden="true"
            hidden
            data-combobox-empty
            className="px-3 py-2 text-sm text-foreground-muted"
          >
            {t("Nothing matches your search.")}
          </p>
        </div>
      </div>
      <template data-combobox-option dangerouslySetInnerHTML={{ __html: OPTION_ROW }} />
    </div>
  );
}
