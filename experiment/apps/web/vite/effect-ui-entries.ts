import type { Plugin, Rolldown } from "vite";

const ASSETS_MODULE_ID = "virtual:zagrajmy/effect-ui-assets";

const RESOLVED_ASSETS_MODULE_ID = `\0${ASSETS_MODULE_ID}`;

type EntryAssets = Readonly<{
  entryScript: string;
  modulePreloads: readonly string[];
  stylesheets: readonly string[];
}>;

const isChunk = (
  output: Rolldown.OutputBundle[string]
): output is Rolldown.OutputChunk => output.type === "chunk";

const FOLDKIT_MODULE =
  /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:foldkit|@foldkit[\\/][^\\/]+)[\\/]/u;

const staticClosure = (
  chunks: ReadonlyMap<string, Rolldown.OutputChunk>,
  entry: Rolldown.OutputChunk
) => {
  const reached = new Map<string, Rolldown.OutputChunk>();

  const visit = (chunk: Rolldown.OutputChunk) => {
    if (reached.has(chunk.fileName)) {
      return;
    }

    reached.set(chunk.fileName, chunk);

    for (const imported of chunk.imports) {
      const next = chunks.get(imported);

      if (next !== undefined) {
        visit(next);
      }
    }
  };

  visit(entry);

  return [...reached.values()];
};

const entryAssets = (
  closure: readonly Rolldown.OutputChunk[],
  base: string
): EntryAssets => {
  const [entry, ...imports] = closure;

  return {
    entryScript: `${base}${entry?.fileName ?? ""}`,
    modulePreloads: imports.map((chunk) => `${base}${chunk.fileName}`),
    stylesheets: [
      ...new Set(
        closure.flatMap((chunk) => [...(chunk.viteMetadata?.importedCss ?? [])])
      ),
    ].map((stylesheet) => `${base}${stylesheet}`),
  };
};

const chunkName = (entry: string) => `eui-${entry}`;

const foldkitModulesIn = (closure: readonly Rolldown.OutputChunk[]) =>
  closure.flatMap((chunk) =>
    chunk.moduleIds.filter((id) => FOLDKIT_MODULE.test(id))
  );

export const effectUiEntries = (options: {
  readonly entries: Readonly<Record<string, string>>;
}): Plugin => {
  let assets: Readonly<Record<string, EntryAssets>> | undefined;

  return {
    apply: "build",
    config: () => ({
      environments: {
        client: {
          build: {
            rolldownOptions: {
              input: Object.fromEntries(
                Object.entries(options.entries).map(([entry, source]) => [
                  chunkName(entry),
                  source,
                ])
              ),
            },
          },
        },
      },
    }),
    generateBundle: {
      handler(_options, bundle) {
        if (this.environment.name !== "client") {
          return;
        }

        const chunks = new Map(
          Object.values(bundle)
            .filter(isChunk)
            .map((chunk) => [chunk.fileName, chunk] as const)
        );

        const { base } = this.environment.config;

        assets = Object.fromEntries(
          Object.keys(options.entries).map((entry) => {
            const chunk = [...chunks.values()].find(
              (candidate) =>
                candidate.isEntry && candidate.name === chunkName(entry)
            );

            if (chunk === undefined) {
              throw new Error(
                `The client build emitted no entry chunk for the Effect UI page "${entry}".`
              );
            }

            const closure = staticClosure(chunks, chunk);
            const foldkitModules = foldkitModulesIn(closure);

            if (foldkitModules.length > 0) {
              const sources = closure
                .flatMap((reached) => reached.moduleIds)
                .filter(
                  (id) =>
                    !FOLDKIT_MODULE.test(id) &&
                    (this.getModuleInfo(id)?.importedIds ?? []).some(
                      (imported) => FOLDKIT_MODULE.test(imported)
                    )
                );

              throw new Error(
                `The Effect UI page "${entry}" reaches Foldkit modules (${foldkitModules.join(", ")}) through: ${sources.join(", ")}`
              );
            }

            return [entry, entryAssets(closure, base)];
          })
        );
      },
      order: "post",
    },
    load(id) {
      if (id !== RESOLVED_ASSETS_MODULE_ID) {
        return null;
      }

      if (assets === undefined) {
        throw new Error(
          "The Effect UI page assets are unknown: build the client environment before the server."
        );
      }

      return `export default ${JSON.stringify(assets)};\n`;
    },
    name: "zagrajmy:effect-ui-entries",
    resolveId(id) {
      return id === ASSETS_MODULE_ID ? RESOLVED_ASSETS_MODULE_ID : undefined;
    },
    sharedDuringBuild: true,
  };
};
