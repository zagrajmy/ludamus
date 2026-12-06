import { constVoid } from "effect/Function";

const CELL = "[data-room-lanes-cell]";

const MEASURING = "data-tile-measuring";

const SIZE = "--tile-block-size";

const SIZED = "data-tile-block-size";

const whenIdle = (run: () => void) => {
  if ("requestIdleCallback" in globalThis) {
    const handle = requestIdleCallback(run, { timeout: 1000 });

    return () => {
      cancelIdleCallback(handle);
    };
  }

  const handle = setTimeout(run, 200);

  return () => {
    clearTimeout(handle);
  };
};

const release = (cells: readonly HTMLElement[]) => {
  for (const cell of cells) {
    if (cell.hasAttribute(SIZED)) {
      cell.removeAttribute(SIZED);
      cell.style.removeProperty(SIZE);
    }
  }
};

const naturalContentHeight = (cell: HTMLElement) =>
  cell.firstElementChild?.getBoundingClientRect().height ?? null;

const measure = (cells: readonly HTMLElement[]) => {
  for (const cell of cells) {
    cell.setAttribute(MEASURING, "");
  }

  const heights = cells.map(naturalContentHeight);

  for (const [index, cell] of cells.entries()) {
    const height = heights[index] ?? null;
    cell.removeAttribute(MEASURING);

    if (height !== null) {
      cell.style.setProperty(SIZE, `${height}px`);
      cell.setAttribute(SIZED, "");
    }
  }
};

const cellsOf = (lanes: HTMLElement) => [
  ...lanes.querySelectorAll<HTMLElement>(CELL),
];

const columnsOf = (lanes: HTMLElement) =>
  lanes.querySelector<HTMLElement>(".room-lanes-grid")?.style
    .gridTemplateColumns ?? "";

export const watchTileWidths = (lanes: HTMLElement) => {
  const columns = columnsOf(lanes);

  const widths = new Map(
    cellsOf(lanes).map((cell) => [cell, cell.style.width])
  );

  return () =>
    columns === columnsOf(lanes)
      ? cellsOf(lanes).filter((cell) => widths.get(cell) !== cell.style.width)
      : cellsOf(lanes);
};

export const containRoomTiles = (
  options: Readonly<{ lanes: HTMLElement; signal: AbortSignal }>
) => {
  const { lanes, signal } = options;
  let cancel: () => void = constVoid;

  const unsized = () =>
    cellsOf(lanes).filter(
      (cell) => cell.hidden === false && !cell.hasAttribute(SIZED)
    );

  const measureWhenSettled = async () => {
    await document.fonts.ready;
    const cells = signal.aborted ? [] : unsized();

    if (cells.length > 0) {
      measure(cells);
    }
  };

  const resized = (cells: readonly HTMLElement[]) => {
    cancel();
    release(cells);
    cancel = whenIdle(() => {
      void measureWhenSettled();
    });
  };

  signal.addEventListener(
    "abort",
    () => {
      cancel();
      release(cellsOf(lanes));
    },
    { once: true }
  );
  resized([]);

  return resized;
};
