import { useEffect, useRef, useState } from "react";

import type { Option } from "./event/filtering";

import { Combobox } from "./event/Combobox";

type Choice = Option & { selected?: boolean };

/** What a `combobox:sync` carries: `[value, label]` pairs for a list the page assembled. */
const suppliedOptions = (event: Event): Option[] | undefined => {
  const supplied: unknown = event instanceof CustomEvent ? event.detail?.options : undefined;
  if (!Array.isArray(supplied)) return undefined;
  return supplied.map(([value, label]: [string, string]) => ({ value, label }));
};

/**
 * Django's `{% tessera_combobox multiple=True %}` inside a form: a native multiple select until
 * script runs, then the combobox, posting one hidden field per chosen value. A
 * `combobox:sync` on the combobox appends the page's own options to the server's and drops
 * the chosen values no option names any more.
 */
export function FormCombobox({
  id,
  name,
  label,
  labelClass,
  choices,
}: {
  id: string;
  name: string;
  label: string;
  labelClass: string;
  choices: Choice[];
}) {
  const root = useRef<HTMLDivElement>(null);
  const [upgraded, setUpgraded] = useState(false);
  const [extra, setExtra] = useState<Option[]>([]);
  const [values, setValues] = useState(() =>
    choices.filter((choice) => choice.selected).map((choice) => choice.value),
  );
  const options = [...choices, ...extra];

  useEffect(() => setUpgraded(true), []);

  useEffect(() => {
    const element = root.current?.querySelector("[data-combobox]");
    if (!element) return undefined;
    const onSync = (event: Event) => {
      const supplied = suppliedOptions(event);
      const next = supplied ?? extra;
      if (supplied) setExtra(supplied);
      const known = new Set([...choices, ...next].map((option) => option.value));
      setValues((current) => current.filter((value) => known.has(value)));
    };
    element.addEventListener("combobox:sync", onSync);
    return () => element.removeEventListener("combobox:sync", onSync);
  }, [upgraded, choices, extra]);

  const labelId = `${id}-label`;
  return (
    <div ref={root}>
      <label id={labelId} htmlFor={upgraded ? `${id}-input` : id} className={labelClass}>
        {label}
      </label>
      {upgraded ? (
        <>
          <Combobox
            id={id}
            labelId={labelId}
            options={options}
            values={values}
            onChange={setValues}
            placeholder=""
          />
          {values.map((value) => (
            <input key={value} type="hidden" name={name} value={value} />
          ))}
        </>
      ) : (
        <select
          id={id}
          name={name}
          multiple
          defaultValue={values}
          className="w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm text-foreground"
        >
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
