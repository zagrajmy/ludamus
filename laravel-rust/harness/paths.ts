import path from "node:path";

const rust = path.resolve(import.meta.dirname, "..");

const repo = path.resolve(rust, "..");

const e2e = path.join(repo, "tests", "e2e");

const djangoStatic = path.join(repo, "src", "ludamus", "static");

export const harnessPaths = {
  database: path.join(repo, "dev.e2e.sqlite3"),
  djangoVendoredHtmx: path.join(djangoStatic, "vendor", "htmx.min.js"),
  djangoViteManifest: path.join(djangoStatic, "vite", "manifest.json"),
  e2e,
  e2eEnv: path.join(repo, ".env.e2e"),
  bloodwright: path.join(e2e, "node_modules", ".bin", "bloodwright"),
  playwright: path.join(e2e, "node_modules", ".bin", "playwright"),
  playwrightConfig: path.join(e2e, "playwright.config.ts"),
  repo,
  results: path.join(rust, "harness", "results"),
  rust,
  rustBinary: path.join(rust, "target", "release", "zagrajmy-rust"),
  rustManifest: path.join(rust, "public", "build", "manifest.json"),
  rustSsr: path.join(rust, "bootstrap", "ssr", "app.js"),
  specs: path.join(e2e, "tests"),
  venvBin: path.join(repo, ".venv", "bin"),
} as const;
