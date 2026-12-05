import { readFileSync } from "node:fs";

// Linux /proc sampling for the processes behind a benchmark target, so the
// report can say what a server (and a sidecar it leans on) cost under load.

export type ProcessUsage = Readonly<{
  cpuSeconds: number;
  peakRssBytes: number;
}>;

const clockTicksPerSecond = 100;

const rssOf = (pid: number) => {
  const line = readFileSync(`/proc/${pid}/status`, "utf-8")
    .split("\n")
    .find((entry) => entry.startsWith("VmRSS:"));

  return line === undefined ? 0 : Number(line.split(/\s+/u)[1]) * 1024;
};

const cpuSecondsOf = (pid: number) => {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf-8");
  // NOTE: the command name in field 2 may hold spaces; fields after its ")" are fixed.
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const userTicks = Number(fields[11]);
  const systemTicks = Number(fields[12]);

  return (userTicks + systemTicks) / clockTicksPerSecond;
};

export const sampleProcesses = (pids: Readonly<Record<string, number>>) => {
  const startCpu = Object.fromEntries(
    Object.entries(pids).map(([name, pid]) => [name, cpuSecondsOf(pid)])
  );
  const peaks: Record<string, number> = Object.fromEntries(
    Object.keys(pids).map((name) => [name, 0])
  );
  const sample = () => {
    for (const [name, pid] of Object.entries(pids)) {
      peaks[name] = Math.max(peaks[name] ?? 0, rssOf(pid));
    }
  };
  sample();
  const timer = setInterval(sample, 250);

  return (): Record<string, ProcessUsage> => {
    clearInterval(timer);
    sample();

    return Object.fromEntries(
      Object.entries(pids).map(([name, pid]) => [
        name,
        {
          cpuSeconds: cpuSecondsOf(pid) - (startCpu[name] ?? 0),
          peakRssBytes: peaks[name] ?? 0,
        },
      ])
    );
  };
};
