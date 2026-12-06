import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { clientCatalog } from "./vite/client-catalog.ts";
import { effectUiEntries } from "./vite/effect-ui-entries.ts";
import { serverBuild } from "./vite/server-build.ts";

const sourceDirectory = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [
    tailwindcss(),
    clientCatalog({
      sourceDirectories: [
        sourceDirectory("./src"),
        sourceDirectory("../../packages/auth/src"),
        sourceDirectory("../../packages/capability/src"),
        sourceDirectory("../../packages/core/src"),
        sourceDirectory("../../packages/database/src"),
        sourceDirectory("../../packages/i18n/src"),
      ],
    }),
    effectUiEntries({
      entries: {
        about: "/src/client/effect-ui/entries/about.ts",
        "event-page": "/src/client/effect-ui/entries/event-page.ts",
        "events-feed": "/src/client/effect-ui/entries/events-feed.ts",
        panel: "/src/client/effect-ui/entries/panel.ts",
        landing: "/src/client/effect-ui/entries/landing.ts",
        static: "/src/client/effect-ui/entries/static.ts",
        task: "/src/client/effect-ui/entries/task.ts",
        propose: "/src/client/effect-ui/entries/propose.ts",
      },
    }),
    serverBuild({
      clientOutDir: "dist/client",
      serverEntry: "/src/entry.server.ts",
      serverOutDir: "dist/server",
    }),
  ],
});
