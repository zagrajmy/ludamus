import { Effect, Layer } from "effect";

import { shellIslands } from "../shell/hydrate.js";

import "../../../styles/index.css";

Layer.launch(shellIslands).pipe(Effect.runFork);
