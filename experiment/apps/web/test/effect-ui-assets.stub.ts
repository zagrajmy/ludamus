import type { EffectUiAssets } from "../src/server/effect-ui/render.js";

const entry = (name: string) => ({
  entryScript: `/assets/eui-${name}.js`,
  modulePreloads: [],
  stylesheets: ["/assets/styles.css"],
});

const assets: EffectUiAssets = {
  app: entry("app"),
  "event-page": entry("event-page"),
  landing: entry("landing"),
  panel: entry("panel"),
  propose: entry("propose"),
  static: entry("static"),
  task: entry("task"),
};

export default assets;
