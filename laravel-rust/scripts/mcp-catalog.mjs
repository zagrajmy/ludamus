// Writes resources/mcp/<tier>.jsonl: Django's MCP `tools/list` for each tier, one tool per
// line, as Django's registry describes it. The Rust endpoints serve these descriptions.
// usage (from the repository root): node laravel-rust/scripts/mcp-catalog.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.resolve(here, "..", "..");
const environment = Object.fromEntries(
  readFileSync(path.join(repo, ".env.e2e"), "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => {
      const [key, ...value] = line.split("=");
      return [key, value.join("=").replace(/^['"]|['"]$/g, "")];
    }),
);
const program = `
import json, django
django.setup()
from ludamus.gates.mcp.tools import build_registry, build_sphere_organizer_registry
from ludamus.pacts.mcp import SPHERE_ORGANIZER_SCOPE, ToolScope
catalogs = {scope.value: build_registry(scope).describe() for scope in ToolScope}
catalogs[SPHERE_ORGANIZER_SCOPE] = build_sphere_organizer_registry().describe()
print(json.dumps(catalogs))
`;
const output = execFileSync(path.join(repo, ".venv", "bin", "python"), ["-c", program], {
  cwd: repo,
  env: { ...process.env, ...environment, PYTHONPATH: path.join(repo, "src") },
  encoding: "utf8",
});
const tiers = JSON.parse(output.trim().split("\n").at(-1));
for (const [tier, tools] of Object.entries(tiers)) {
  const lines = tools.map((tool) => JSON.stringify(tool));
  writeFileSync(
    path.join(here, "..", "resources", "mcp", `${tier}.jsonl`),
    `${lines.join("\n")}\n`,
  );
}
