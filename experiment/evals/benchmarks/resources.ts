import { readdirSync, readFileSync } from "node:fs";

export type ProcessUsage = Readonly<{
  cpuSeconds: number;
  peakPssBytes: number;
  peakRssBytes: number;
}>;

const clockTicksPerSecond = 100;

const fieldsAfterTheSpaceableCommandName = (stat: string) =>
  stat.slice(stat.lastIndexOf(")") + 2).split(" ");

const statOf = (pid: number) => {
  try {
    return fieldsAfterTheSpaceableCommandName(
      readFileSync(`/proc/${pid}/stat`, "utf-8")
    );
  } catch {
    return [];
  }
};

const rssOf = (pid: number) => {
  try {
    const line = readFileSync(`/proc/${pid}/status`, "utf-8")
      .split("\n")
      .find((entry) => entry.startsWith("VmRSS:"));

    return line === undefined ? 0 : Number(line.split(/\s+/u)[1]) * 1024;
  } catch {
    return 0;
  }
};

const pssOf = (pid: number) => {
  try {
    const line = readFileSync(`/proc/${pid}/smaps_rollup`, "utf-8")
      .split("\n")
      .find((entry) => entry.startsWith("Pss:"));

    return line === undefined ? 0 : Number(line.split(/\s+/u)[1]) * 1024;
  } catch {
    return 0;
  }
};

const cpuSecondsOf = (pid: number) => {
  const fields = statOf(pid);
  const userTicks = Number(fields[11] ?? 0);
  const systemTicks = Number(fields[12] ?? 0);

  return (userTicks + systemTicks) / clockTicksPerSecond;
};

const runningPids = () =>
  readdirSync("/proc")
    .map(Number)
    .filter((pid) => Number.isInteger(pid));

const withDescendants = (root: number) => {
  const parents = new Map(
    runningPids().map((pid) => [pid, Number(statOf(pid)[1] ?? 0)])
  );

  const tree = new Set([root]);
  let grew = true;

  while (grew) {
    grew = false;

    for (const [pid, parent] of parents) {
      if (tree.has(parent) && !tree.has(pid)) {
        tree.add(pid);
        grew = true;
      }
    }
  }

  return [...tree];
};

const sum = (numbers: readonly number[]) =>
  numbers.reduce((total, value) => total + value, 0);

export const treeCpuSeconds = (roots: readonly number[]) =>
  sum(roots.flatMap(withDescendants).map(cpuSecondsOf));

const treeRssBytes = (root: number) => sum(withDescendants(root).map(rssOf));

const treePssBytes = (root: number) => sum(withDescendants(root).map(pssOf));

const rssSamplesPerPssSample = 4;

export const sampleProcesses = (pids: Readonly<Record<string, number>>) => {
  const startCpu = Object.fromEntries(
    Object.entries(pids).map(([name, pid]) => [name, treeCpuSeconds([pid])])
  );

  const peaks: Record<string, number> = Object.fromEntries(
    Object.keys(pids).map((name) => [name, 0])
  );

  const sharedCountedOnce: Record<string, number> = Object.fromEntries(
    Object.keys(pids).map((name) => [name, 0])
  );

  let samples = 0;

  const sample = () => {
    for (const [name, pid] of Object.entries(pids)) {
      peaks[name] = Math.max(peaks[name] ?? 0, treeRssBytes(pid));

      if (samples % rssSamplesPerPssSample === 0) {
        sharedCountedOnce[name] = Math.max(
          sharedCountedOnce[name] ?? 0,
          treePssBytes(pid)
        );
      }
    }

    samples += 1;
  };

  sample();

  const timer = setInterval(sample, 500);

  return (): Record<string, ProcessUsage> => {
    clearInterval(timer);
    sample();

    return Object.fromEntries(
      Object.entries(pids).map(([name, pid]) => [
        name,
        {
          cpuSeconds: treeCpuSeconds([pid]) - (startCpu[name] ?? 0),
          peakPssBytes: sharedCountedOnce[name] ?? 0,
          peakRssBytes: peaks[name] ?? 0,
        },
      ])
    );
  };
};
