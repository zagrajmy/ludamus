import { readdirSync } from "node:fs";

import { harnessPaths } from "./paths.ts";

/**
 * Seconds of test time per spec file, for the files that take 20 or more. Only the balance between
 * shards rests on these: a stale number makes one shard longer and never drops a test.
 */
const SLOW_FILES: ReadonlyMap<string, number> = new Map([
  ["panel.spec.ts", 89],
  ["event-filters.spec.ts", 66],
  ["event-schedule-views.spec.ts", 53],
  ["timetable.spec.ts", 44],
  ["parley-lifecycle.auth.spec.ts", 39],
  ["parley-thread.auth.spec.ts", 38],
  ["session-modal-cover.spec.ts", 36],
  ["landing.spec.ts", 33],
  ["cover-designer.spec.ts", 30],
  ["design.spec.ts", 26],
  ["event-details.spec.ts", 25],
  ["landing-print-transition.spec.ts", 24],
  ["consent-banner.spec.ts", 23],
  ["session-edit.auth.spec.ts", 23],
  ["parley-conversations.auth.spec.ts", 22],
  ["replay-masking.auth.spec.ts", 21],
  ["board.auth.spec.ts", 21],
  ["event-multiselect.spec.ts", 21],
  ["enroll-states.auth.spec.ts", 20],
]);

/** What the files above leave out take on average. */
const OTHER_FILE = 5;

const secondsOf = (file: string) => SLOW_FILES.get(file) ?? OTHER_FILE;

interface Shard {
  readonly files: string[];
  seconds: number;
}

const splitFiles = (total: number): readonly Shard[] => {
  const shards = Array.from({ length: total }, (): Shard => ({ files: [], seconds: 0 }));

  const files = readdirSync(harnessPaths.specs)
    .filter((file) => file.endsWith(".spec.ts"))
    .toSorted((a, b) => secondsOf(b) - secondsOf(a) || (a < b ? -1 : 1));

  for (const file of files) {
    const shortest = shards.reduce((least, shard) =>
      shard.seconds < least.seconds ? shard : least,
    );
    shortest.files.push(file);
    shortest.seconds += secondsOf(file);
  }

  return shards;
};

/**
 * Replaces `--shard=i/N` with that shard's files, slowest first into the emptiest shard.
 *
 * NOTE: Playwright's own shards hold equal counts of tests, in file order. The signed-in specs
 * take half as long again and sort last, so its last shard ran 40% longer than the others.
 */
export const withBalancedShard = (args: readonly string[]): readonly string[] => {
  const flag = args.find((arg) => /^--shard=\d+\/\d+$/u.test(arg));

  // A choice of specs is Playwright's to split. NOTE: the value of a flag written apart from it
  // (`--workers 4`) counts as one too, which only costs the balance.
  if (
    flag === undefined ||
    process.env.E2E_SPECS_DIR !== undefined ||
    args.some((arg) => !arg.startsWith("-"))
  ) {
    return args;
  }

  const [current = 0, total = 0] = flag.slice("--shard=".length).split("/").map(Number);
  const shard = splitFiles(total)[current - 1];

  // Playwright says what is wrong with a shard that does not exist.
  if (shard === undefined || shard.files.length === 0) {
    return args;
  }

  return [
    ...args.filter((arg) => arg !== flag),
    ...shard.files.map((file) => `/tests/${file.replaceAll(".", String.raw`\.`)}$`),
  ];
};
