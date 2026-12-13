import { memo, useEffect } from "react";

import { useT } from "../i18n";
import { Icon } from "./Icon";
import { checkMini, chevronUpDownMini } from "./icons";

export type TesseraOption = {
  value: string;
  label: string;
  selected?: boolean;
  disabled?: boolean;
};

const CHECK_PATH = checkMini.paths[0]?.d ?? "";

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

/**
 * Django's `components/combobox.html`, upgraded by Django's own `combobox.ts`: a native select
 * until script runs, then the APG combobox. Drawn once and never redrawn, because the script
 * rewrites what is inside.
 */
export const TesseraCombobox = memo(function TesseraCombobox({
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
});
