import { fileURLToPath } from "node:url";

import { foldkit } from "@foldkit/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { clientCatalog } from "./vite/client-catalog.ts";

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
    foldkit({
      devToolsMcpPort: false,
      ssr: {
        build: true,
        clientEntry: "/src/client/entry.ts",
        serverEntry: "/src/entry.server.ts",
      },
    }),
  ],
});
