import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const file = "lint-warnings.json";

export function checkBudget(warnings, limit, previous) {
  for (const count of [warnings, limit, previous]) {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid lint warning count");
  }
  if (limit > previous) throw new Error(`Cannot increase ${file} from ${previous} to ${limit}.`);
  if (warnings > limit)
    throw new Error(`${warnings} warnings; fix at least ${warnings - limit} to reach ${limit}.`);
  if (warnings < limit)
    throw new Error(`Warnings fell to ${warnings}; lower ${file} to ${warnings}.`);
}

if (import.meta.main) {
  const limit = JSON.parse(readFileSync(file, "utf8"));
  let previous = limit;
  if (process.env.LINT_BASE) {
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
    const base = git("rev-parse", "--verify", process.env.LINT_BASE);
    if (git("ls-tree", "--name-only", base, "--", file)) {
      previous = JSON.parse(git("show", `${base}:laravel-rust/${file}`));
    }
  }

  const result = spawnSync("npm", ["run", "--silent", "lint", "--", "-f", "json"], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  if (!result.stdout.trimStart().startsWith("{")) throw new Error(result.stdout || "Oxlint failed");
  const { diagnostics, number_of_files: files } = JSON.parse(result.stdout);
  const errors = diagnostics.filter(({ severity }) => severity !== "warning");
  for (const { filename, labels, code, message } of errors) {
    console.error(`${filename}:${labels?.[0]?.span.line ?? 1} ${code}: ${message}`);
  }
  if (result.status !== 0 || !files || errors.length)
    throw new Error("Oxlint failed. Run npm run lint locally.");
  console.log(`Oxlint: ${files} files, ${diagnostics.length} warnings, limit ${limit}.`);
  checkBudget(diagnostics.length, limit, previous);
}
