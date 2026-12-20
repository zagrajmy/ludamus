import type { Dispatch, SetStateAction } from "react";

import type { ListColumn } from "../generated/ListColumn";

import { Pressable } from "../tessera/Button";
import { Checkbox } from "../tessera/Checkbox";
import { Icon } from "./Icon";
import { chevronDownOutline, chevronUpOutline } from "./icons";

export type PickedColumn = ListColumn & { shown: boolean };

/** Django's `_columns_chooser.html` list: tick a column, and move it up or down. */
export function ColumnPicker({
  rows,
  setRows,
  t,
  describedBy,
}: {
  rows: PickedColumn[];
  setRows: Dispatch<SetStateAction<PickedColumn[]>>;
  t: (msgid: string) => string;
  describedBy: string;
}) {
  const move = (index: number, by: number) =>
    setRows((current) => {
      const next = [...current];
      const [row] = next.splice(index, 1);
      next.splice(index + by, 0, row);
      return next;
    });
  return (
    <ul className="space-y-2" aria-label={t("Columns")} aria-describedby={describedBy}>
      {rows.map((row, index) => (
        <li
          key={row.key}
          className="flex items-center gap-3 rounded-xl border border-border bg-bg-secondary px-3 py-2 opacity-60 has-checked:opacity-100"
        >
          <div className="flex-1">
            <Checkbox
              name="columns"
              value={row.key}
              checked={row.shown}
              label={row.label}
              onChange={(event) => {
                const shown = event.target.checked;
                setRows((current) =>
                  current.map((other) => (other.key === row.key ? { ...other, shown } : other)),
                );
              }}
            />
          </div>
          <div className="flex items-center gap-1">
            <Pressable
              className="icon-btn h-11 w-11 justify-center"
              aria-label={t("Move up")}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              <Icon icon={chevronUpOutline} className="w-4 h-4" />
            </Pressable>
            <Pressable
              className="icon-btn h-11 w-11 justify-center"
              aria-label={t("Move down")}
              disabled={index === rows.length - 1}
              onClick={() => move(index, 1)}
            >
              <Icon icon={chevronDownOutline} className="w-4 h-4" />
            </Pressable>
          </div>
        </li>
      ))}
    </ul>
  );
}
