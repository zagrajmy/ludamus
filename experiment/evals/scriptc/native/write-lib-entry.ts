import { mkdirSync, writeFileSync } from "node:fs";

const directory = new URL("dist/", import.meta.url);

mkdirSync(directory, { recursive: true });

writeFileSync(
  new URL("card-lib.ts", directory),
  `import { parseCaptured, renderCards } from "../cards.ts";

export function renderCardsJson(json: string): string {
  return renderCards(parseCaptured(json));
}

export function ping(value: number): number {
  return value + 1;
}
`
);
