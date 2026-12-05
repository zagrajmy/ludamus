import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  // NOTE: the eval harness writes these; formatting them would make every
  // benchmark run leave a dirty tree.
  ignorePatterns: [...(ultracite.ignorePatterns ?? []), "evals/results/**"],
  overrides: [
    {
      files: ["apps/web/test/fixtures/content-migration/*.md"],
      options: { proseWrap: "preserve" },
    },
    {
      files: ["docs/*.md"],
      options: { proseWrap: "preserve" },
    },
  ],
});
