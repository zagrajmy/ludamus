# scriptc trial

A measured trial of scriptc 0.5.1 (TypeScript to native) on the Effect server and the Effect UI render. Every number below was measured on 2026-12-06 on a shared 4-core Linux x64 sandbox (load average 1.3 to 2.5 during the final run). Both sides of each comparison ran in the same sitting, interleaved.

Verdict: **not suitable** for the Effect server or the Effect render today. Revisit when the blockers listed under "Recommendation" are lifted.

## Setup

scriptc 0.5.1 needs Node 24 or later; under Node 22 npm resolves 0.0.32. Nothing is added to the workspace's dependencies.

```sh
T=$SCRATCH/scriptc-tool
mise exec node@26.13.1 -- npm install --prefix $T scriptc@0.5.1 \
  @scriptc/libnode-linux-x64-gnu@0.5.1 @scriptc/runtime-wasm32-wasi@0.5.1
mise install zig@0.15.2   # zig 0.14.1 fails the WASI clock static assertion
export PATH=$T/node_modules/.bin:$PATH
export SCRIPTC_LIBNODE=$T/node_modules/@scriptc/libnode-linux-x64-gnu
```

The libnode pack is 126 MB and embeds Node 24.22.1. Any build that keeps a package in a Node island needs it at build time and at run time.

## Inputs

```sh
for e in capture dense-page dense-render effect-gen ui-small; do
  SCRIPTC_ENTRY=$e apps/web/node_modules/.bin/vite build \
    --config evals/scriptc/vite.config.ts
done
node evals/scriptc/dist/capture.js --seed <seed.sqlite3> \
  --database copy.sqlite3 --out dense.json
```

`capture.ts` runs the real `readEventPage` handler against a copy of the seed database and stores the decoded page (112 sessions) as JSON. `dense-render.ts` renders that page through the real Effect UI document path with stubbed stores and a fixed clock, so the output is deterministic. `assets.json` is the asset manifest extracted from `apps/web/dist/server/fetch.js`.

## Coverage

```sh
(cd apps/server && scriptc coverage src/main.ts --coverage=reached)
scriptc coverage evals/scriptc/probe/effect-gen.ts --coverage=reached
scriptc coverage evals/scriptc/probe/ui-small.ts --coverage=reached
scriptc coverage evals/scriptc/dense-page.ts --coverage=reached
scriptc coverage evals/scriptc/dist/<entry>.js --coverage=reached   # bundles
```

| entry | statements | static | islands | top blockers |
| --- | --- | --- | --- | --- |
| server `main.ts` | 170 | 140 (82%) | effect, @effect/platform-node, @redis/client | SC2013 workspace packages without own .d.ts (×29), SC1090 binding forms (AppConfig ×6), unbounded `import()`, SC2020 `http.createServer` as a value |
| `effect-gen.ts` | 4 | 4 (100%) | effect (11 object-model, 19 runtime gaps) | effect in an island |
| `ui-small.ts` | 3 | 3 (100%) | effect (65 reasons) | effect in an island |
| `dense-page.ts` | 4,297 | 4,103 (95%) | effect (87), marked | needs DOM types (26 SC0001 without a dom reference), SC2013 core ×32 / i18n ×6, SC1090 binding forms (Locale ×33, translator ×24), SC2020 DOM classes |
| `effect-gen.js` bundle | 820 | 806 (98%) | none | SC1090 computed method names (`[Symbol.iterator]`) at run time |
| `ui-small.js` bundle | n/a | n/a | none | SC1090 void-typed call read as a value (preflight) |
| `dense-page.js` bundle | 26,997 | 26,890 (99%) | none | SC1090 computed class fields without initializer (7, build fails) |

## Builds

| target | result | binary | build time |
| --- | --- | --- | --- |
| `effect-gen.ts` (effect island) | builds, crashes: SC1071 generator reflection across the island | 80.7 MB | 49 s |
| `effect-gen.ts --native effect` | builds, crashes at init: SC1090 Object.prototype reflection | 13.3 MB | 222 s |
| `effect-gen.js` bundle | builds, crashes: SC1090 computed method name | 3.5 MB | 10 s |
| `ui-small.ts` (effect island) | builds and runs, output identical | 80.7 MB | 84 s |
| `dense-page.js` bundle | fails, 7 errors | none | 127 s |
| `island/main.ts` + `--node-island=dense-render.js` | builds and runs, output identical | 3.8 MB + 126 MB libnode | 20 s |
| `native/card-render.ts` release / speed | builds and runs, output identical | 1.10 MB / 1.32 MB | not recorded |
| `native/cards.json` library to wasm32-wasi | builds, output identical | 0.78 MB | not recorded |

```sh
scriptc build evals/scriptc/island/main.ts \
  --node-island=./evals/scriptc/island/dense-render.js -o dense-island
scriptc build evals/scriptc/native/card-render.ts -o card-release
scriptc build evals/scriptc/native/card-render.ts --optimization=speed -o card-speed
node evals/scriptc/native/write-lib-entry.ts
(cd evals/scriptc/native && SCRIPTC_TARGET=wasm32-wasi \
  scriptc build --lib --profile cards.json -o cards.wasm)
```

The library profile requires exported `function` declarations (SC4002), which the `func-style` lint rule forbids, so `write-lib-entry.ts` generates that entry into the ignored `native/dist/`.

The largest build of ours that runs is the dense page: a native bench loop with the whole render (Effect, Effect UI, app code) in a Node island. **0% of the render path is native.** The hand-written card renderer is 100% native.

## Byte identity

| comparison | result |
| --- | --- |
| dense page, island binary vs Node 26 | identical, 368,486 bytes, sha256 57a1b45b9b3cb89c… |
| dense page harness vs live server page | identical except two `"now"` timestamps |
| cards, Node vs release vs speed vs wasm | identical, 130,358 bytes, sha256 7903eb06da53a81b… |

## Measurements

```sh
python3 -I evals/scriptc/measure.py measure.json
node evals/scriptc/wasm-host.ts --wasm cards.wasm --data dense.json --rounds 3000
```

Median of three interleaved runs, (min-max). Startup is wall time of a run with no loop; peak RSS is the child's ru_maxrss. On Linux that includes the measuring Python parent's RSS before exec, so values near 13 to 16 MB are that floor, not the program; for the scriptc card binaries the table gives VmHWM from `/proc/<pid>/status` instead. Raw data in `results.json`.

Dense page, 2,000 renders after 200 warm-up:

| runner | ms per render | renders/s | startup ms | peak RSS MB |
| --- | --- | --- | --- | --- |
| node 26.13.1 | 12.93 (12.88-19.69) | 77.3 | 441 (294-462) | 381 (377-621) |
| node 24.22.1 | 12.97 (12.79-14.50) | 77.1 | 344 (338-375) | 469 (468-475) |
| scriptc native main + Node island | 14.46 (14.04-14.86) | 69.2 | 332 (294-366) | 674 (659-682) |

Cards (no Effect), 20,000 renders after 2,000 warm-up:

| runner | ms per render | renders/s | startup ms | peak RSS MB |
| --- | --- | --- | --- | --- |
| node 26.13.1 | 0.51 (0.48-0.54) | 1,966 | 95 (82-103) | 154 (153-155) |
| node 24.22.1 | 0.64 (0.63-0.69) | 1,566 | 104 (102-111) | 231 (229-231) |
| scriptc release | 0.29 (0.27-0.30) | 3,396 | 5.8 (5.3-6.1) | 4.8 (VmHWM, one run) |
| scriptc speed | 0.25 (0.23-0.25) | 4,071 | 4.3 (4.3-5.6) | 4.9 (VmHWM, one run) |

Calling one compiled function from Node through Wasm (Node 26, 3,000 calls, three runs):

| call | ms per call |
| --- | --- |
| `ping` (f64 in, f64 out) | 0.00013 (0.00012-0.00014) |
| card render in Node | 0.456 (0.451-0.471) |
| card render in Wasm, pre-encoded input | 2.82 (2.49-3.00) |
| card render in Wasm, from objects (stringify + encode) | 3.01 (2.82-3.10) |

## Recommendation

Not suitable now. The island build gives no speed-up: it renders 12% slower than Node, uses 1.4 to 1.8× the RSS and ships a 126 MB libnode. Plain typed code compiles well (2.0× faster than Node 26, 20× faster startup, about 30× less RSS), but our render path is Effect, and Effect does not compile. A Wasm island called from Node is 6× slower than Node itself for the card render.

Revisit when scriptc supports: computed method names and computed class fields (SC1090); Object.prototype reflection and Proxy / setPrototypeOf / defineProperties (Effect's island reasons); generators crossing an island (SC1071); and when our packages ship a `scriptc` export condition (SC2013) and the server render stops importing DOM-typed client modules.

Effects if adopted: build time 20 s to 4 min per binary; debugging through scriptc's own dev build rather than Node inspector; client bundle unaffected; deployment would carry libnode for as long as any island remains.
