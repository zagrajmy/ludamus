import { fileURLToPath } from "node:url";

import { foldkit } from "@foldkit/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { clientCatalog } from "./vite/client-catalog.ts";
import { effectUiEntries } from "./vite/effect-ui-entries.ts";
import { withoutViewIdentityFor } from "./vite/view-identity-scope.ts";

const sourceDirectory = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

const runtimeNeutralDirectories = [
  sourceDirectory("./src/client/effect-ui/"),
  sourceDirectory("./src/ui/icons/"),
  sourceDirectory("../../packages/"),
];

const runtimeNeutralModules = new Set(
  [
    "./src/client/about/flags.ts",
    "./src/client/enroll-page/notices.ts",
    "./src/client/event-page/combobox.ts",
    "./src/client/event-page/enrollment/confirm-choice.ts",
    "./src/client/event-page/enrollment/model.ts",
    "./src/client/event-page/filters.ts",
    "./src/client/event-page/flags.ts",
    "./src/client/event-page/room-lanes.ts",
    "./src/client/event-page/schedule-now.ts",
    "./src/client/event-page/schedule-rail.ts",
    "./src/client/event-page/schedule-state.ts",
    "./src/client/events-feed/cards.ts",
    "./src/client/content-page/flags.ts",
    "./src/client/events-feed/flags.ts",
    "./src/client/panel/chrome.ts",
    "./src/client/panel/facilitators/flags.ts",
    "./src/client/panel/facilitators/labels.ts",
    "./src/client/panel/facilitators/query.ts",
    "./src/client/panel/leaving.ts",
    "./src/client/landing/flags.ts",
    "./src/client/landing/model.ts",
    "./src/client/not-found/flags.ts",
    "./src/client/rpc.ts",
    "./src/client/shell/browser.ts",
    "./src/client/shell/flags.ts",
    "./src/ui/avatar-person.ts",
    "./src/ui/bookmark-icons.ts",
    "./src/client/propose/answers.ts",
    "./src/client/propose/flags.ts",
    "./src/client/propose/look.ts",
    "./src/client/propose/model.ts",
    "./src/client/propose/write-in-chips.ts",
    "./src/ui/avatar.ts",
    "./src/ui/brand-marks.ts",
    "./src/ui/cx.ts",
    "./src/ui/flash-message.ts",
    "./src/ui/icon.ts",
    "./src/ui/i18n.ts",
    "./src/ui/icons.ts",
    "./src/ui/paths.ts",
    "./src/ui/surfaces.ts",
    "./src/ui/theme.ts",
  ].map(sourceDirectory)
);

const isRuntimeNeutral = (id: string) =>
  runtimeNeutralModules.has(id) ||
  runtimeNeutralDirectories.some((directory) => id.startsWith(directory));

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
    withoutViewIdentityFor(
      foldkit({
        devToolsMcpPort: false,
        ssr: {
          build: true,
          clientEntry: "/src/client/entry.ts",
          serverEntry: "/src/entry.server.ts",
        },
      }),
      isRuntimeNeutral
    ),
  ],
});
