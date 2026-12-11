import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";

import { parseCaptured, renderCards } from "./native/cards.ts";

type CardsExports = Readonly<{
  cards_init: () => void;
  cards_ping: (value: number) => number;
  cards_render: (
    input: number,
    length: number,
    outPointer: number,
    outLength: number
  ) => void;
  memory: WebAssembly.Memory;
  scriptc_alloc: (size: number) => number;
  scriptc_free: (pointer: number) => void;
}>;

const argOf = (name: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  const value = at === -1 ? undefined : process.argv[at + 1];

  if (value === undefined) {
    throw new Error(`--${name} is required`);
  }

  return value;
};

const rounds = Number(argOf("rounds"));

const json = readFileSync(argOf("data"), "utf-8");

const captured = parseCaptured(json);

const wasi = new WASI({ version: "preview1" });

const module = new WebAssembly.Module(readFileSync(argOf("wasm")));

const instance = new WebAssembly.Instance(module, {
  ...wasi.getImportObject(),
  scriptc: {
    panic: (pointer: number, length: number) => {
      throw new Error(`the module panicked (${length} bytes at ${pointer})`);
    },
  },
});

const isCardsExports = (
  value: WebAssembly.Exports
): value is CardsExports & WebAssembly.Exports =>
  "cards_render" in value && value.memory instanceof WebAssembly.Memory;

const { exports } = instance;

if (!isCardsExports(exports)) {
  throw new Error("the module does not export the cards profile");
}

wasi.initialize(instance);

exports.cards_init();

const encoder = new TextEncoder();

const decoder = new TextDecoder();

const slots = exports.scriptc_alloc(8);

const renderInWasm = (input: Uint8Array) => {
  const pointer = exports.scriptc_alloc(input.length);
  new Uint8Array(exports.memory.buffer, pointer, input.length).set(input);
  exports.cards_render(pointer, input.length, slots, slots + 4);
  const view = new DataView(exports.memory.buffer);
  const resultPointer = view.getUint32(slots, true);
  const resultLength = view.getUint32(slots + 4, true);

  const html = decoder.decode(
    new Uint8Array(exports.memory.buffer, resultPointer, resultLength)
  );

  exports.scriptc_free(pointer);

  return html;
};

const timed = (label: string, work: () => number) => {
  for (let round = 0; round < rounds / 10; round += 1) {
    work();
  }

  const started = performance.now();
  let checksum = 0;

  for (let round = 0; round < rounds; round += 1) {
    checksum += work();
  }

  const perCall = (performance.now() - started) / rounds;

  process.stdout.write(
    `${label} per-call-ms ${perCall.toFixed(5)} checksum ${checksum}\n`
  );
};

const encoded = encoder.encode(json);

const inWasm = renderInWasm(encoded);

const inNode = renderCards(captured);

process.stdout.write(
  `identical ${String(inWasm === inNode)} bytes ${inNode.length}\n`
);

timed("ping", () => exports.cards_ping(1));

timed("node-render", () => renderCards(captured).length);

timed("wasm-render-preencoded", () => renderInWasm(encoded).length);

timed(
  "wasm-render-from-objects",
  () => renderInWasm(encoder.encode(JSON.stringify(captured))).length
);
