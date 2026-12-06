import { benchRenders, requiredArg } from "../bench-loop.ts";
import { openDensePage } from "./dense-render.js";

await benchRenders(
  openDensePage({ assets: requiredArg("assets"), data: requiredArg("data") })
);
