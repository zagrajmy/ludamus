import { fileURLToPath } from "node:url";

const here = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

const entry = process.env.SCRIPTC_ENTRY ?? "dense-page";

const entryFile = new Map([
  ["capture", "./capture.ts"],
  ["dense-page", "./dense-page.ts"],
  ["dense-render", "./dense-render.ts"],
  ["effect-gen", "./probe/effect-gen.ts"],
  ["ui-small", "./probe/ui-small.ts"],
]);

const workspacePackages = ["auth", "capability", "core", "database", "i18n"];

export default {
  build: {
    emptyOutDir: false,
    minify: false,
    outDir: here(entry === "dense-render" ? "./island" : "./dist"),
    rolldownOptions: {
      input: { [entry]: here(entryFile.get(entry) ?? `./${entry}.ts`) },
      output: { codeSplitting: false, entryFileNames: "[name].js" },
    },
    ssr: true,
    target: "esnext",
  },
  logLevel: "warn",
  resolve: {
    alias: workspacePackages.flatMap((name) => [
      {
        find: new RegExp(`^@zagrajmy/${name}$`, "u"),
        replacement: here(`../../packages/${name}/src/index.ts`),
      },
      {
        find: new RegExp(`^@zagrajmy/${name}/(.+)$`, "u"),
        replacement: here(`../../packages/${name}/src/$1.ts`),
      },
    ]),
  },
  ssr: { noExternal: true },
};
