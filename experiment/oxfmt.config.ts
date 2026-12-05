import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    "evals/results/**",
    "evals/REPORT.md",
  ],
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
