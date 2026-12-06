import type { PageRenderer } from "../bench-loop.ts";

export declare const openDensePage: (
  paths: Readonly<{ assets: string; data: string }>
) => PageRenderer;
