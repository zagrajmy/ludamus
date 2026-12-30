import base, { ignorePatterns } from "@hasparus/oxlint-config";
import inertia from "@inertiajs/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import laravel from "laravel-vite-plugin";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, lazyPlugins } from "vite-plus";

import policy, { generated } from "./oxlint.policy.ts";

/**
 * Django's cover designer is imported as it is; its `../modal` is Django's page-wide modal
 * module (URL sync, history, session-card morphs), which this app's shell does not run.
 * The designer gets the four names it uses from `resources/js/cover-designer/modal.ts`.
 */
const coverDesignerModal = {
  name: "cover-designer-modal",
  enforce: "pre" as const,
  resolveId(source: string, importer: string | undefined) {
    if (source === "../modal" && importer?.includes("/client/src/cover-designer/")) {
      return fileURLToPath(new URL("./resources/js/cover-designer/modal.ts", import.meta.url));
    }
    return null;
  },
};

/** Django's Vite config: every Font Awesome icon name with the style that draws it. */
const fontAwesomeSvgs = new URL(
  "../src/ludamus/client/node_modules/@fortawesome/fontawesome-free/svgs/",
  import.meta.url,
);
const konwencikIconStyles = Object.fromEntries(
  ["regular", "brands", "solid"].flatMap((style) =>
    readdirSync(fileURLToPath(new URL(`${style}/`, fontAwesomeSvgs)))
      .filter((file) => file.endsWith(".svg"))
      .map((file) => [file.slice(0, -4), style]),
  ),
);

// NOTE: Django's client scripts (the chat, the combobox), imported where they live rather than
// copied. Their bare imports resolve from this package (`dedupe`), which pins the versions
// Django's client pins.
const client = fileURLToPath(new URL("../src/ludamus/client/src", import.meta.url));

const jsx = fileURLToPath(new URL("./resources/js/jsx", import.meta.url));

export default defineConfig({
  // NOTE: the prologue (consent, the privacy revision) is its own `prologue-<hash>.js`, as
  // Django's page loads it: the privacy spec holds that one request back to keep a document
  // older than a consent change.
  build: {
    // For the e2e suite's coverage (README.md, End-to-end suite); a release ships no sources.
    sourcemap: process.env.E2E_COVERAGE === "1",
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [{ name: "prologue", test: /resources\/js\/(prologue|privacy-controller)\.ts$/ }],
        },
      },
    },
  },
  define: {
    __KONWENCIK_ICON_STYLES__: JSON.stringify(konwencikIconStyles),
  },
  lint: {
    extends: [base, policy],
    overrides: [
      {
        files: ["resources/js/pages/**/*.tsx"],
        rules: { "import/no-default-export": "off" },
      },
    ],
    settings: {
      "better-tailwindcss": {
        detectComponentClasses: true,
        entryPoint: fileURLToPath(new URL("./resources/css/app.css", import.meta.url)),
      },
    },
    ignorePatterns: [
      ...ignorePatterns,
      ...generated,
      "public/**",
      "bootstrap/ssr/**",
      "storage/**",
      "target/**",
    ],
    options: { typeAware: true, typeCheck: true },
  },
  fmt: {
    printWidth: 120,
    tabWidth: 4,
    singleQuote: true,
    ignorePatterns: ["resources/js/generated/**", "**/*.md", "resources/views/**"],
  },
  plugins: lazyPlugins(() => [
    coverDesignerModal,
    laravel({
      input: "resources/js/app.tsx",
      refresh: ["resources/views/**"],
      // The Rust server uses HTTP by default.
      detectTls: false,
    }),
    // One SSR worker per core: a single Node process renders one page at a time, and the dense
    // event page queues behind itself under a handful of concurrent visitors.
    inertia({ ssr: { cluster: true } }),
    // NOTE: React's own runtime, with texts that touch joined into one (`jsx/join-text.ts`).
    react({ jsxImportSource: "@/jsx" }),
    tailwindcss(),
  ]),
  resolve: {
    alias: { "@client": client, "@/jsx": jsx },
    dedupe: ["react", "react-dom", "agents", "@shadcn/react", "@ui-sdk/core", "frimousse"],
  },
  server: {
    host: "localhost",
    // The app writes to storage/ and Cargo to target/: neither is a change to the frontend.
    watch: { ignored: ["**/storage/**", "**/target/**"] },
  },
});
