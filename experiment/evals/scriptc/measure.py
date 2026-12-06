"""Run each renderer three times, interleaved, and print medians with spread.

Usage: python3 -I measure.py <config.json>

The config maps a suite name to its loop arguments and to the commands that
run the same loop: {"suites": {"dense": {"loop": [...], "commands": {...}}}}.
Every command is run once with no rounds (startup: wall time of loading the
program and rendering once) and once with the suite's loop arguments
(throughput and peak RSS), per run. Peak RSS is the child's own ru_maxrss
from wait4.
"""

import json
import os
import pathlib
import statistics
import sys
import time
from typing import TypedDict

RUNS = 3

type Series = dict[str, list[float]]


class Suite(TypedDict):
    loop: list[str]
    commands: dict[str, list[str]]


class Finished(TypedDict):
    stdout: str
    wall_ms: float
    peak_rss_mb: float


def read_all(descriptor: int) -> str:
    with os.fdopen(descriptor, "rb") as stream:
        return stream.read().decode()


def run(command: list[str]) -> Finished:
    out_read, out_write = os.pipe()
    err_read, err_write = os.pipe()
    actions = [
        (os.POSIX_SPAWN_DUP2, out_write, 1),
        (os.POSIX_SPAWN_DUP2, err_write, 2),
        (os.POSIX_SPAWN_CLOSE, out_read),
        (os.POSIX_SPAWN_CLOSE, err_read),
    ]
    started = time.perf_counter()
    pid = os.posix_spawn(command[0], command, os.environ, file_actions=actions)
    os.close(out_write)
    os.close(err_write)
    stdout = read_all(out_read)
    stderr = read_all(err_read)
    _pid, status, usage = os.wait4(pid, 0)
    wall_ms = (time.perf_counter() - started) * 1000
    code = os.waitstatus_to_exitcode(status)
    if code != 0:
        message = f"{command[0]} exited {code}: {stderr[-400:]}"
        raise RuntimeError(message)
    return {"stdout": stdout, "wall_ms": wall_ms, "peak_rss_mb": usage.ru_maxrss / 1024}


def field(line: str, name: str) -> float:
    parts = line.split()
    return float(parts[parts.index(name) + 1])


def spread(values: list[float]) -> str:
    return f"{statistics.median(values):.2f} ({min(values):.2f}-{max(values):.2f})"


def measure(suite: Suite) -> dict[str, Series]:
    results: dict[str, Series] = {
        name: {"ms": [], "rps": [], "start": [], "rss": []}
        for name in suite["commands"]
    }
    for _round in range(RUNS):
        for name, command in suite["commands"].items():
            results[name]["start"].append(run(command)["wall_ms"])
            looped = run([*command, *suite["loop"]])
            results[name]["rss"].append(looped["peak_rss_mb"])
            line = looped["stdout"].strip().splitlines()[-1]
            results[name]["ms"].append(field(line, "per-render-ms"))
            results[name]["rps"].append(field(line, "renders-per-s"))
    return results


def table(suite_name: str, suite: Suite, results: dict[str, Series]) -> str:
    rows = [
        f"\n{suite_name}: loop {' '.join(suite['loop'])}",
        "| runner | ms per render | renders/s | startup ms | peak RSS MB |",
        "|---|---|---|---|---|",
    ]
    for name, values in results.items():
        cells = [spread(values[key]) for key in ("ms", "rps", "start", "rss")]
        rows.append(f"| {name} | {' | '.join(cells)} |")
    return "\n".join(rows) + "\n"


def main() -> None:
    with pathlib.Path(sys.argv[1]).open(encoding="utf-8") as handle:
        config = json.load(handle)
    report = {}
    for suite_name, suite in config["suites"].items():
        report[suite_name] = measure(suite)
        sys.stdout.write(table(suite_name, suite, report[suite_name]))
    sys.stdout.write(json.dumps(report) + "\n")


if __name__ == "__main__":
    main()
