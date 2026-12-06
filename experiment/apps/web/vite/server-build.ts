import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { Plugin } from "vite";

const SERVER_CHUNK = "fetch";

const MANIFEST_FILE = "build.json";

type Options = Readonly<{
  clientOutDir: string;
  serverEntry: string;
  serverOutDir: string;
}>;

export const serverBuild = (options: Options): Plugin => {
  let serverFile: string | undefined;

  return {
    apply: "build",
    buildApp: {
      handler: async (builder) => {
        if (serverFile === undefined) {
          throw new Error("The server environment produced no entry chunk.");
        }

        const { root } = builder.config;

        const directory = (outDir: string) =>
          path.relative(root, path.resolve(root, outDir)).split("\\").join("/");

        await writeFile(
          path.resolve(root, options.serverOutDir, MANIFEST_FILE),
          `${JSON.stringify(
            {
              client: directory(options.clientOutDir),
              schemaVersion: 1,
              server: directory(options.serverOutDir),
              serverEntry: serverFile,
            },
            undefined,
            2
          )}\n`
        );
      },
      order: "post",
    },
    config: (user) => ({
      builder:
        user.builder?.buildApp === undefined
          ? {
              buildApp: async (builder) => {
                const { client, ssr: server } = builder.environments;

                if (client === undefined || server === undefined) {
                  throw new Error(
                    "The build declares no client or ssr environment."
                  );
                }

                await builder.build(client);
                await builder.build(server);
              },
            }
          : {},
      environments: {
        client: { build: { outDir: options.clientOutDir } },
        ssr: {
          build: {
            outDir: options.serverOutDir,
            rolldownOptions: { input: { [SERVER_CHUNK]: options.serverEntry } },
            ssr: true,
          },
        },
      },
    }),
    generateBundle: {
      handler(_options, bundle) {
        if (this.environment.name !== "ssr") {
          return;
        }

        const entry = Object.values(bundle).find(
          (output) =>
            output.type === "chunk" &&
            output.isEntry &&
            output.name === SERVER_CHUNK
        );

        serverFile = entry?.fileName;
      },
      order: "post",
    },
    name: "zagrajmy:server-build",
    sharedDuringBuild: true,
  };
};
