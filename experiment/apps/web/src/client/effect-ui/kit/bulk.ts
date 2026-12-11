import { Effect, Option, Stream } from "effect";

export const closestWithin = (event: Event, selector: string) =>
  event.target instanceof Element
    ? Option.fromNullishOr(event.target.closest(selector)).pipe(
        Option.filter(
          (element): element is HTMLElement => element instanceof HTMLElement
        )
      )
    : Option.none<HTMLElement>();

export const selectionEvents = Stream.suspend(() =>
  Stream.fromEventListener<Event>(document, "change")
).pipe(
  Stream.map((event) =>
    closestWithin(event, "[data-bulk-row], [data-bulk-all]").pipe(
      Option.filter(
        (element): element is HTMLInputElement =>
          element instanceof HTMLInputElement
      ),
      Option.map((input) => ({
        checked: input.checked,
        isAll: Object.hasOwn(input.dataset, "bulkAll"),
      }))
    )
  ),
  Stream.filter(Option.isSome),
  Stream.map((selection) => selection.value)
);

export const syncBulkSelection = (
  options: Readonly<{
    checked: boolean;
    enableActions: boolean;
    isAll: boolean;
  }>
) =>
  Effect.sync(() => {
    const rows = [
      ...document.querySelectorAll<HTMLInputElement>("[data-bulk-row]"),
    ];

    if (options.isAll) {
      for (const row of rows) {
        row.checked = options.checked;
      }
    }

    const selected = rows.filter((row) => row.checked).length;

    const all = document.querySelector<HTMLInputElement>("[data-bulk-all]");

    if (all !== null) {
      all.checked = rows.length > 0 && selected === rows.length;
    }

    const count = document.querySelector("#bulk-selected-count");

    if (count !== null) {
      count.textContent = String(selected);
    }

    if (options.enableActions) {
      for (const action of document.querySelectorAll<HTMLButtonElement>(
        "[data-bulk-action]"
      )) {
        action.disabled = selected === 0;
      }
    }
  });

export const selectedIds = Effect.sync(() =>
  [
    ...document.querySelectorAll<HTMLInputElement>("[data-bulk-row]:checked"),
  ].map((row) => Number(row.value))
);
