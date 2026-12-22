import type { CaptureSnapshotResult, SnapshotNode } from "agent-device";

import { describe, expect, test } from "bun:test";

import type { Rect } from "./snapshot";

import {
  fieldNamed,
  type ListSwipeReading,
  listSwipeVerdict,
  MIN_LIST_SCROLL_PT,
  listBox,
  optionNodes,
  rowsInBox,
  VISIBLE_ROWS,
} from "./list-swipe";
import { decodeEntities, namesFrom } from "./page";
import {
  ABOVE_TOLERANCE_PT,
  MIN_SCROLL_PT,
  pageEndVerdict,
  type PageEndReading,
  UNDER_TOLERANCE_PT,
} from "./page-end";
import {
  centreOnScreen,
  collapse,
  describeNode,
  labelOf,
  lowestNodes,
  matchesScopeLabel,
  medianShift,
  placed,
  pollUntil,
  scrollBars,
  scrollerViewport,
  toolbarTop,
  viewportOf,
} from "./snapshot";

const screen = { x: 0, y: 0, width: 402, height: 874 };
const rect = (y: number) => ({ x: 100, y, width: 40, height: 20 });
// NOTE: the runner's node and snapshot types carry ~20 required fields these
// pure helpers never read; the cast keeps a fixture to the fields under test.
const node = (fields: Partial<SnapshotNode>): SnapshotNode =>
  ({ ref: "1", index: 0, ...fields }) as SnapshotNode;
const tree = (nodes: SnapshotNode[]): CaptureSnapshotResult =>
  ({ nodes, truncated: false }) as CaptureSnapshotResult;
// A labelled node at a known height, so a fixture reads as a page position.
const at = (label: string, y: number, height = 20): SnapshotNode =>
  node({ label, rect: { x: 0, y, width: 300, height } });

describe("collapse", () => {
  test("squeezes whitespace runs the way an accessibility engine does", () => {
    expect(collapse("  Jump   to\n  time  ")).toBe("Jump to time");
  });

  test("leaves an already normal name alone", () => {
    expect(collapse("Close")).toBe("Close");
  });
});

describe("labelOf", () => {
  test("prefers the label and normalizes it", () => {
    expect(labelOf(node({ label: " Open  details " }))).toBe("Open details");
  });

  test("falls back to the value, then to an empty string", () => {
    expect(labelOf(node({ value: "42" }))).toBe("42");
    expect(labelOf(node({}))).toBe("");
  });
});

describe("matchesScopeLabel", () => {
  test("accepts the bare name and the name with the runner's role suffix", () => {
    expect(matchesScopeLabel("Jump to time", "Jump to time")).toBe(true);
    expect(matchesScopeLabel("Jump to time, navigation", "Jump to time")).toBe(true);
  });

  test("rejects a longer name that merely starts with the scope", () => {
    expect(matchesScopeLabel("Jump to timeline", "Jump to time")).toBe(false);
    expect(matchesScopeLabel("", "Jump to time")).toBe(false);
  });
});

describe("centreOnScreen", () => {
  test("accepts a rect centred clear of Safari's chrome", () => {
    expect(centreOnScreen(rect(400), screen)).toBe(true);
  });

  test("rejects rects centred inside the top and bottom chrome bands", () => {
    expect(centreOnScreen(rect(0), screen)).toBe(false);
    expect(centreOnScreen(rect(860), screen)).toBe(false);
  });
});

describe("viewportOf", () => {
  test("reads the root node's rect", () => {
    expect(viewportOf(tree([node({ rect: screen })]))).toEqual(screen);
  });

  test("falls back to a finite shape when the tree is empty", () => {
    expect(viewportOf(tree([])).width).toBeGreaterThan(0);
  });
});

describe("pollUntil", () => {
  test("returns the first non-null probe result", async () => {
    let calls = 0;
    const result = await pollUntil(async () => (++calls < 3 ? null : "found"), {
      timeoutMs: 1000,
      intervalMs: 1,
    });
    expect(result).toBe("found");
    expect(calls).toBe(3);
  });

  test("probes at least once and concludes null only after the window", async () => {
    let calls = 0;
    const started = Date.now();
    const result = await pollUntil(
      async () => {
        calls += 1;
        return null;
      },
      { timeoutMs: 50, intervalMs: 10 },
    );
    expect(result).toBeNull();
    expect(calls).toBeGreaterThan(1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });

  // The budgets in mobile.yml are all sized on this: a window bounds how many
  // more probes start, never how long one may run.
  test("accepts a result that arrives after the window closed", async () => {
    const result = await pollUntil(
      async () => {
        await Bun.sleep(30);
        return "late";
      },
      { timeoutMs: 5, intervalMs: 1 },
    );
    expect(result).toBe("late");
  });

  test("lets a throwing probe abort the poll", async () => {
    const boom = pollUntil(
      async () => {
        throw new Error("device in use");
      },
      { timeoutMs: 1000, intervalMs: 1 },
    );
    await expect(boom).rejects.toThrow("device in use");
  });
});

describe("decodeEntities", () => {
  test("decodes an escaped ampersand the way an aria-label serves it", () => {
    expect(decodeEntities("Open details for Research &amp; Development")).toBe(
      "Open details for Research & Development",
    );
  });

  test("does not double-unescape a served entity", () => {
    expect(decodeEntities("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
  });
});

describe("describeNode", () => {
  test("renders the fields a failure dump needs", () => {
    expect(
      describeNode(node({ ref: "7", type: "link", rect: rect(400), label: "Close" })),
    ).toContain('ref=@7 x=100 y=400 w=40 h=20 hittable=undefined label="Close"');
  });
});

describe("scrollBars", () => {
  test("returns the rects of the vertical scroll indicators and nothing else", () => {
    const nodes = [
      node({ label: "Vertical scroll bar, 1 page", rect: rect(0) }),
      node({ label: "Horizontal scroll bar, 1 page", rect: rect(10) }),
      node({ label: "Vertical scroll bar, 3 pages" }),
      at("Card", 20),
    ];
    expect(scrollBars(nodes)).toEqual([rect(0)]);
  });
});

describe("scrollerViewport", () => {
  // Verbatim from a device run: four scroll views spanning the whole 874pt
  // screen, and one inset 62pt top and bottom by Safari's chrome.
  const bar = (y: number, height: number): Rect => ({ x: 396, y, width: 6, height });
  const observed = [bar(0, 874), bar(0, 874), bar(0, 874), bar(0, 874), bar(62, 750)];

  test("passes over the scroll views that span the whole screen", () => {
    expect(scrollerViewport(observed, screen)).toEqual({ x: 396, y: 62, width: 6, height: 750 });
  });

  test("takes the tallest of several inset scrollers, which is the outermost", () => {
    const nested = [bar(200, 90), bar(62, 750), bar(120, 400)];
    expect(scrollerViewport(nested, screen)?.height).toBe(750);
  });

  test("reports nothing rather than guessing when every scroller spans the screen", () => {
    expect(scrollerViewport([bar(0, 874), bar(0, 874)], screen)).toBeNull();
  });
});

describe("medianShift", () => {
  test("reports how far the page travelled between two snapshots", () => {
    const before = [at("Card A", 100), at("Card B", 300), at("Card C", 500)];
    const after = [at("Card A", -350), at("Card B", -150), at("Card C", 50)];
    expect(medianShift(before, after)).toBe(-450);
  });

  test("is not dragged off by the sticky elements that stay put", () => {
    // The header and the toolbar do not move; three cards do. A mean would
    // report -270 and read as a page half-scrolled.
    const before = [
      at("Filters", 70),
      at("Jump to time", 90),
      ...[100, 300, 500].map((y, i) => at(`Card ${i}`, y)),
    ];
    const after = [
      at("Filters", 70),
      at("Jump to time", 90),
      ...[-350, -150, 50].map((y, i) => at(`Card ${i}`, y)),
    ];
    expect(medianShift(before, after)).toBe(-450);
  });

  test("reports nothing rather than a number when too few nodes match", () => {
    expect(
      medianShift([at("Card A", 100), at("Card B", 200)], [at("Card A", 0), at("Card B", 100)]),
    ).toBeNull();
    expect(medianShift([at("Card A", 100)], [at("Card Z", 0)])).toBeNull();
  });

  test("drops labels that occur more than once, which cannot be matched up", () => {
    // Two "Close" buttons give no way to say which became which, so they are
    // not anchors. The cards move by distinct amounts so that counting the
    // duplicate would shift the median: -200 with it dropped, -250 without.
    const before = [
      at("Close", 10),
      at("Close", 800),
      ...[100, 300, 500].map((y, i) => at(`Card ${i}`, y)),
    ];
    const after = [
      at("Close", 800),
      at("Close", 10),
      ...[0, 100, 200].map((y, i) => at(`Card ${i}`, y)),
    ];
    expect(medianShift(before, after)).toBe(-200);
  });

  test("ignores nodes with no rect and nodes with no label", () => {
    const before = [
      node({ label: "Card A" }),
      at("Card B", 300),
      at("Card C", 500),
      at("Card D", 700),
      node({ rect: rect(0) }),
    ];
    const after = [
      node({ label: "Card A" }),
      at("Card B", 100),
      at("Card C", 300),
      at("Card D", 500),
      node({ rect: rect(9) }),
    ];
    expect(medianShift(before, after)).toBe(-200);
  });

  test("reads a page that did not move as zero, which is the failure it guards", () => {
    const still = [at("Card A", 100), at("Card B", 300), at("Card C", 500)];
    expect(medianShift(still, still)).toBe(0);
  });

  test("averages the middle pair when the anchors are even in number", () => {
    const before = [0, 1, 2, 3].map((i) => at(`Card ${i}`, 100 * i));
    const after = [-460, -350, -240, -130].map((y, i) => at(`Card ${i}`, y + 100 * i));
    expect(medianShift(before, after)).toBe(-295);
  });
});

describe("lowestNodes", () => {
  test("lists the lowest labelled nodes, lowest first, capped", () => {
    const nodes = [
      at("Top", 0),
      at("Middle", 400),
      at("Bottom", 800),
      at("Vertical scroll bar", 0),
    ];
    expect(lowestNodes(nodes, 2)).toBe('800..820 "Bottom"; 400..420 "Middle"');
  });

  test("excerpts a long label rather than printing all of it", () => {
    const label = "Autumn Open Playtest • Root Domain Sphere and a great deal more after that";
    expect(lowestNodes([at(label, 0)], 1)).toBe(`0..20 ${JSON.stringify(label.slice(0, 40))}`);
  });
});

describe("toolbarTop", () => {
  test("finds the toolbar by its buttons running to the screen's bottom edge", () => {
    // Verbatim from a device run: the Back button at 776..874 on an 874pt screen.
    const nodes = [at("Back", 776, 98), at("Terms of Service", 732, 19), at("Safari", 0, 874)];
    expect(toolbarTop(nodes, screen)).toBe(776);
  });

  test("ignores full-height chrome and content that merely ends low", () => {
    const nodes = [at("Safari", 0, 874), at("Back", 0, 874), at("Card", 700, 60)];
    expect(toolbarTop(nodes, screen)).toBeNull();
  });

  test("requires the node to reach the screen's edge, not merely approach it", () => {
    expect(toolbarTop([at("Back", 776, 97)], screen)).toBeNull();
  });

  test("ignores content that runs past the screen's edge", () => {
    // Verbatim from a device run: the event page's footer at 458..916.
    const nodes = [at("content information", 458, 458), at("Back", 776, 98)];
    expect(toolbarTop(nodes, screen)).toBe(776);
  });

  test("takes the highest edge when several buttons share the bar", () => {
    const nodes = [at("Share", 780, 94), at("Back", 776, 98), at("Tabs", 778, 96)];
    expect(toolbarTop(nodes, screen)).toBe(776);
  });
});

describe("pageEndVerdict", () => {
  // The device's own numbers: toolbar at 776, page ending at 775.
  const measured: PageEndReading = {
    gestures: 3,
    shift: -1765,
    pageEnd: 775,
    barTop: 776,
    scroller: { x: 396, y: 62, width: 6, height: 750 },
    screen,
    footerLink: /^Terms of Service(,|$)/i,
    lowest: '732..751 "Terms of Service"',
  };

  test("is silent when the page ends at the toolbar", () => {
    expect(pageEndVerdict(measured)).toBeNull();
    expect(pageEndVerdict({ ...measured, pageEnd: 776 + UNDER_TOLERANCE_PT })).toBeNull();
    expect(pageEndVerdict({ ...measured, pageEnd: 776 - ABOVE_TOLERANCE_PT })).toBeNull();
  });

  test("reports a page that ends under the toolbar as cut short", () => {
    const verdict = pageEndVerdict({ ...measured, pageEnd: 812 });
    expect(verdict).toMatch(/^The page is cut short/);
    expect(verdict).toContain("the last 36pt of content is under the bar");
  });

  test("reports a page that ends well above the toolbar as a short shell", () => {
    const verdict = pageEndVerdict({ ...measured, pageEnd: 700 });
    expect(verdict).toMatch(/^The shell is shorter than the room/);
    expect(verdict).toContain("76pt of body background");
  });

  test("blames the harness, not the page, when the gestures did not land", () => {
    expect(pageEndVerdict({ ...measured, shift: MIN_SCROLL_PT - 1 })).toMatch(/measured nothing/);
    expect(pageEndVerdict({ ...measured, shift: null })).toMatch(/unknown distance/);
  });

  test("names a missing footer before a missing toolbar", () => {
    expect(pageEndVerdict({ ...measured, pageEnd: null })).toMatch(/no footer link matching/);
    expect(pageEndVerdict({ ...measured, pageEnd: null, barTop: null })).toMatch(
      /no footer link matching/,
    );
    expect(pageEndVerdict({ ...measured, barTop: null })).toMatch(/toolbar is not in the/);
  });

  test("does not read a geometric miss into a run that measured nothing", () => {
    expect(pageEndVerdict({ ...measured, shift: 0, pageEnd: 900 })).toMatch(/measured nothing/);
  });
});

describe("namesFrom", () => {
  test("collects the captured names, decoded and collapsed", () => {
    const html = '<a data-host="Ann  &amp; Bo"></a><a data-host="Cy"></a><a data-host=""></a>';
    expect(namesFrom(html, /data-host="([^"]*)"/g)).toEqual(new Set(["Ann & Bo", "Cy"]));
  });
});

describe("optionNodes", () => {
  const hosts = new Set(["Host 001", "Host 002", "Host 003"]);

  test("keeps the named rows, one per name", () => {
    const nodes = optionNodes(
      [at("Host 003", 300), at("Search hosts…", 100), at("Host 001", 200), at("Host 001", 200)],
      hosts,
    );
    expect(nodes.map(labelOf)).toEqual(["Host 003", "Host 001"]);
  });

  test("drops a row without a rect, which nothing could swipe from", () => {
    expect(optionNodes([node({ label: "Host 002" })], hosts)).toEqual([]);
  });
});

describe("listBox", () => {
  // The device's own numbers: fourteen rendered rows from y=63, 36pt apart,
  // six of them shown through a box the keyboard leaves above the field.
  const rows = placed(Array.from({ length: 14 }, (_, i) => at(`Host ${i + 1}`, 63 + 36 * i, 36)));
  const page = node({ label: "Vertical scroll bar, 2 pages", rect: screen });

  test("is the scroll view around the first row, never the page's own", () => {
    const box = { x: 33, y: 59, width: 336, height: 224 };
    const scroller = node({ label: "Vertical scroll bar, 12 pages", rect: box });
    expect(listBox([page, scroller], rows)).toEqual(box);
  });

  test("falls back to the first rows the list can show", () => {
    expect(listBox([page], rows)).toEqual({ x: 0, y: 63, width: 300, height: 36 * VISIBLE_ROWS });
    expect(listBox([page], [])).toBeNull();
  });
});

describe("rowsInBox", () => {
  test("keeps the rows drawn inside the box, top to bottom", () => {
    const rows = placed([at("Host 003", 135), at("Host 001", 63), at("Host 007", 279)]);
    const box = { x: 0, y: 59, width: 300, height: 224 };
    expect(rowsInBox(rows, box).map((row) => row.label)).toEqual(["Host 001", "Host 003"]);
  });
});

describe("fieldNamed", () => {
  const label = node({ label: "HOST", rect: { x: 24, y: 300, width: 40, height: 20 } });
  const field = node({
    type: "TextField",
    label: "HOST",
    rect: { x: 24, y: 330, width: 354, height: 44 },
  });

  test("picks the node typed as a field, whatever case the device reports its name in", () => {
    expect(fieldNamed([label, field], "Host")).toBe(field);
  });

  test("never settles for the label sharing the field's name", () => {
    expect(fieldNamed([label], "Host")).toBeNull();
    expect(fieldNamed([label, field], "Track")).toBeNull();
  });
});

describe("listSwipeVerdict", () => {
  // The device's own shape: a swipe of three rows, then a tap on the third.
  const measured: ListSwipeReading = {
    rowsBefore: 10,
    shift: -108,
    valueBefore: "Search hosts…",
    valueAfterSwipe: "Search hosts…",
    openAfterSwipe: true,
    tapped: "Host 004",
    valueAfterTap: "Host 004",
  };

  test("is silent when the swipe scrolls and the tap picks", () => {
    expect(listSwipeVerdict(measured)).toBeNull();
  });

  test("reports a swipe that picked, before anything else", () => {
    const verdict = listSwipeVerdict({
      ...measured,
      valueAfterSwipe: "Host 002",
      openAfterSwipe: false,
      shift: null,
    });
    expect(verdict).toMatch(/^A swipe through the list picked an option/);
    expect(verdict).toContain('"Host 002"');
  });

  test("reports a swipe that closed the list without picking", () => {
    expect(listSwipeVerdict({ ...measured, openAfterSwipe: false, shift: null })).toMatch(
      /closed it without picking/,
    );
  });

  test("blames the harness, not the list, when the swipe did not scroll", () => {
    expect(listSwipeVerdict({ ...measured, shift: MIN_LIST_SCROLL_PT - 1 })).toMatch(
      /measured nothing/,
    );
    expect(listSwipeVerdict({ ...measured, shift: null })).toMatch(/unknown distance/);
  });

  test("reports a tap that no longer picks", () => {
    const verdict = listSwipeVerdict({ ...measured, valueAfterTap: "Search hosts…" });
    expect(verdict).toMatch(/^A tap on "Host 004" no longer picks it/);
    expect(listSwipeVerdict({ ...measured, tapped: null, valueAfterTap: null })).toMatch(
      /no row was inside the list's box/,
    );
  });
});
