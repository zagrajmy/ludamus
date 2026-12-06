import path from "node:path";

const experiment = path.resolve(import.meta.dirname, "../..");

const repo = path.resolve(experiment, "..");

const e2e = path.join(repo, "tests", "e2e");

export const harnessPaths = {
  database: path.join(repo, "dev.e2e.sqlite3"),
  djangoVendoredHtmx: path.join(
    repo,
    "src",
    "ludamus",
    "static",
    "vendor",
    "htmx.min.js"
  ),
  djangoViteManifest: path.join(
    repo,
    "src",
    "ludamus",
    "static",
    "vite",
    "manifest.json"
  ),
  e2e,
  e2eEnv: path.join(repo, ".env.e2e"),
  experiment,
  media: path.join(repo, "src", "ludamus", "media"),
  playwright: path.join(e2e, "node_modules", ".bin", "playwright"),
  playwrightConfig: path.join(e2e, "playwright.config.ts"),
  repo,
  results: path.join(experiment, "evals", "results"),
  rust: path.join(repo, "laravel-rust"),
  rustBinary: path.join(
    repo,
    "laravel-rust",
    "target",
    "release",
    "zagrajmy-rust"
  ),
  rustManifest: path.join(
    repo,
    "laravel-rust",
    "public",
    "build",
    "manifest.json"
  ),
  rustSsr: path.join(repo, "laravel-rust", "bootstrap", "ssr", "app.js"),
  serverEntry: path.join(experiment, "apps", "server", "dist", "main.js"),
  specs: path.join(e2e, "tests"),
  venvBin: path.join(repo, ".venv", "bin"),
  webManifest: path.join(
    experiment,
    "apps",
    "web",
    "dist",
    "server",
    "foldkit.build.json"
  ),
} as const;
