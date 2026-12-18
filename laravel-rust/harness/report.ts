import { readFileSync } from "node:fs";

const STATUSES = ["expected", "unexpected", "flaky", "skipped"] as const;

type TestStatus = (typeof STATUSES)[number];

export interface Tally {
  readonly failed: number;
  readonly flaky: number;
  readonly passed: number;
  readonly skipped: number;
}

export const emptyCounts: Tally = {
  failed: 0,
  flaky: 0,
  passed: 0,
  skipped: 0,
};

const bump: Readonly<Record<TestStatus, (counts: Tally) => Tally>> = {
  expected: (counts) => ({ ...counts, passed: counts.passed + 1 }),
  flaky: (counts) => ({
    ...counts,
    flaky: counts.flaky + 1,
    passed: counts.passed + 1,
  }),
  skipped: (counts) => ({ ...counts, skipped: counts.skipped + 1 }),
  unexpected: (counts) => ({ ...counts, failed: counts.failed + 1 }),
};

class ReportShapeError extends Error {
  override readonly name = "ReportShapeError";
}

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const record = (value: unknown, where: string): Json => {
  if (!isRecord(value)) {
    throw new ReportShapeError(`${where} is not an object`);
  }

  return value;
};

const list = (value: unknown, where: string): readonly unknown[] => {
  if (!Array.isArray(value)) {
    throw new ReportShapeError(`${where} is not a list`);
  }

  return value;
};

const text = (value: unknown, where: string): string => {
  if (typeof value !== "string") {
    throw new ReportShapeError(`${where} is not a string`);
  }

  return value;
};

const statusOf = (value: unknown, where: string): TestStatus => {
  const status = STATUSES.find((known) => known === value);

  if (status === undefined) {
    throw new ReportShapeError(`${where} is not one of ${STATUSES.join(", ")}`);
  }

  return status;
};

interface SpecStatuses {
  readonly file: string;
  readonly statuses: readonly TestStatus[];
}

const specOf = (value: unknown, where: string): SpecStatuses => {
  const spec = record(value, where);

  return {
    file: text(spec.file, `${where}.file`),
    statuses: list(spec.tests, `${where}.tests`).map((test, index) => {
      const at = `${where}.tests[${index}]`;

      return statusOf(record(test, at).status, `${at}.status`);
    }),
  };
};

const specsOf = (value: unknown, where: string): readonly SpecStatuses[] => {
  const suite = record(value, where);

  return [
    ...list(suite.specs, `${where}.specs`).map((spec, index) =>
      specOf(spec, `${where}.specs[${index}]`),
    ),
    ...list(suite.suites ?? [], `${where}.suites`).flatMap((child, index) =>
      specsOf(child, `${where}.suites[${index}]`),
    ),
  ];
};

export interface ReadReport {
  readonly byFile: ReadonlyMap<string, Tally>;
  readonly durationMs: number;
  readonly errors: readonly string[];
}

const decode = (parsed: unknown): ReadReport => {
  const report = record(parsed, "the report");
  const { duration } = record(report.stats, "stats");

  if (typeof duration !== "number" || !Number.isFinite(duration)) {
    throw new ReportShapeError("stats.duration is not a number");
  }

  const byFile = new Map<string, Tally>();

  const specs = list(report.suites, "suites").flatMap((suite, index) =>
    specsOf(suite, `suites[${index}]`),
  );

  for (const spec of specs) {
    for (const status of spec.statuses) {
      byFile.set(spec.file, bump[status](byFile.get(spec.file) ?? emptyCounts));
    }
  }

  return {
    byFile,
    durationMs: duration,
    errors: list(report.errors, "errors").map((error, index) => {
      const { message } = record(error, `errors[${index}]`);

      return typeof message === "string" ? message : "unknown error";
    }),
  };
};

export const readReport = (file: string): ReadReport => {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf-8"));

  try {
    return decode(parsed);
  } catch (error) {
    if (error instanceof ReportShapeError) {
      throw new ReportShapeError(
        `${file}: ${error.message}; Playwright's JSON report has another shape.`,
      );
    }

    throw error;
  }
};

export const totalOf = (counts: Iterable<Tally>): Tally => {
  let total = emptyCounts;

  for (const count of counts) {
    total = {
      failed: total.failed + count.failed,
      flaky: total.flaky + count.flaky,
      passed: total.passed + count.passed,
      skipped: total.skipped + count.skipped,
    };
  }

  return total;
};
