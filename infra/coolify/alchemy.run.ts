import * as Coolify from "@lachieh/alchemy-coolify";
import * as Alchemy from "alchemy";
import { passphraseEncryption } from "alchemy/State/PassphraseEncryption";
import { Effect, Layer } from "effect";
import { readFileSync } from "node:fs";

import { placement, rustServer, stageName } from "./rust.js";

export default Alchemy.Stack(
  "LudamusRust",
  {
    providers: Coolify.providers(),
    state: Alchemy.localState().pipe(Layer.provide(passphraseEncryption()), Layer.orDie),
  },
  Effect.gen(function* () {
    const stage = stageName(yield* Alchemy.Stage);
    const target = placement(readFileSync(`./${stage}.local.json`, "utf8"));
    return yield* rustServer(stage, target);
  }),
);
