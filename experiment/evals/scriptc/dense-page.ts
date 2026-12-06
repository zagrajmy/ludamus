import { benchRenders, requiredArg } from "./bench-loop.ts";
import { openDensePage } from "./dense-render.ts";

await benchRenders(
  openDensePage({ assets: requiredArg("assets"), data: requiredArg("data") })
);
