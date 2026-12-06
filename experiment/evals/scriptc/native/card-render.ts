import { readFileSync, writeFileSync } from "node:fs";

import { parseCaptured, renderCards } from "./cards.ts";

const argOf = (name: string): string | undefined => {
  const at = process.argv.indexOf(`--${name}`);

  return at === -1 ? undefined : process.argv[at + 1];
};

const dataPath = argOf("data");

if (dataPath === undefined) {
  throw new Error("--data is required");
}

const captured = parseCaptured(readFileSync(dataPath, "utf-8"));

const html = renderCards(captured);

const out = argOf("out");

if (out !== undefined) {
  writeFileSync(out, html);
}

const warmup = Number(argOf("warmup") ?? "0");

const rounds = Number(argOf("rounds") ?? "0");

let bytes = 0;

for (let round = 0; round < warmup; round += 1) {
  bytes += renderCards(captured).length;
}

if (rounds > 0) {
  const started = performance.now();

  for (let round = 0; round < rounds; round += 1) {
    bytes += renderCards(captured).length;
  }

  const elapsed = performance.now() - started;

  process.stdout.write(
    `renders ${rounds} ms ${elapsed.toFixed(1)} per-render-ms ${(elapsed / rounds).toFixed(4)} renders-per-s ${((rounds * 1000) / elapsed).toFixed(1)} bytes ${html.length} checksum ${bytes}\n`
  );
}
