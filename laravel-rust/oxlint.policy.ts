import { fileURLToPath } from "node:url";
import { defineConfig } from "oxlint";

export const generated = ["resources/js/generated/**"];

export default defineConfig({
  jsPlugins: [
    "eslint-plugin-better-tailwindcss",
    fileURLToPath(new URL("./lint/ludamus.mjs", import.meta.url)),
  ],
  ignorePatterns: generated,
  overrides: [
    {
      files: ["resources/js/**/*.tsx"],
      rules: {
        "ludamus/replay-mask": "error",
        "better-tailwindcss/no-restricted-classes": [
          "error",
          {
            restrict: [
              {
                pattern: "(^|:)!?transition-all!?$",
                message:
                  "Transition only the properties that change, e.g. transition-colors or transition-shadow.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["resources/js/**/*.tsx"],
      excludeFiles: ["resources/js/tessera/**"],
      rules: { "ludamus/tessera-controls": "error" },
    },
  ],
});
