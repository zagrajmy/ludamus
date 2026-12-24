import type { CoverageReportOptions } from "monocart-coverage-reports";

import { readFile } from "node:fs/promises";
import path from "node:path";

const repoRoot = path.resolve(__dirname, "..", "..");

export const collecting = !!process.env.COVERAGE_FILE?.endsWith(".coverage.e2e");

const djangoClient = {
  assets: "/static/vite/",
  name: "Client TypeScript",
  outputDir: "coverage-client",
  sources: ["src/ludamus/client/src/"],
};

// The Rust site's pages, which import some of Django's client as it is.
const rustPages: typeof djangoClient = {
  assets: "/build/",
  name: "Rust site TypeScript",
  outputDir: "coverage-rust-client",
  sources: ["laravel-rust/resources/js/", "src/ludamus/client/src/"],
};

// laravel-rust/harness/playwright-run.ts sets this.
const site = process.env.E2E_COVERAGE_SITE === "rust" ? rustPages : djangoClient;

/** `client/src/` and `resources/js/`: bundles name their sources from different directories. */
const tail = (directory: string) => directory.split("/").slice(-3).join("/");

export const isMapped = (sourcePath: string) =>
  site.sources.some((directory) => sourcePath.startsWith(directory));

export const coverageOptions: CoverageReportOptions = {
  name: site.name,
  outputDir: path.join(repoRoot, site.outputDir),
  reports: [["lcovonly", { file: "lcov.info" }], "console-summary"],
  // Vite's own auto-named `chunk-*.js`, `preload-helper-*.js` and
  // `rolldown-runtime-*.js` output (shared code it factors out across entry
  // points: a CJS/ESM interop helper, the dynamic-import preloader, the
  // bundler's module runtime) carries no sourcemap back to a first-party
  // file — there is no TS source to map to by design.
  // Parley's dependencies are the first to pull one in; excluding it here
  // keeps the real signal in global-teardown.ts's unmapped-sources check,
  // which otherwise cannot tell that gap apart from a stale/reused server.
  entryFilter: (entry) => {
    // Only `import"./x.js";` or `export{a as b}from"./x.js";`: no code, so no sourcemap.
    const isImportStub =
      /^(?:(?:import|export\s*\{[^{}]*\}\s*from)\s*["']\.\/[^"'\n]+["'];\s*)+$/u.test(
        entry.source ?? "",
      );
    // `pl-*.js` is the Rust site's Polish catalog, which is data.
    const isViteChunk = /\/assets\/(?:chunk|pl|preload-helper|rolldown-runtime)-[^/]*\.js$/u.test(
      entry.url,
    );
    return entry.url.includes(site.assets) && !isImportStub && !isViteChunk;
  },
  // NOTE: the Rust site's come from disk: specs visit hosts that Node cannot resolve, and the
  // privacy spec's server may be gone when a map is read.
  sourceMapResolver: async (url, defaultResolver) => {
    if (site !== rustPages) return defaultResolver(url);
    const { pathname } = new URL(url);
    return readFile(path.join(repoRoot, "laravel-rust/public", pathname), "utf8");
  },
  sourceFilter: (sourcePath) =>
    !sourcePath.includes("node_modules/") &&
    site.sources.some((directory) => sourcePath.includes(tail(directory))),
  sourcePath: (filePath) => {
    for (const directory of site.sources) {
      const at = filePath.indexOf(tail(directory));
      if (at !== -1) return `${directory}${filePath.slice(at + tail(directory).length)}`;
    }
    return filePath;
  },
};
