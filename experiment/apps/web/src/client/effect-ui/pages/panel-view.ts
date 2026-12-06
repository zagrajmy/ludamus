import type { View } from "effect/ui";

import type { PanelHeaderView } from "../shell/panel-frame.js";

export type PanelPageView<M> = Readonly<{
  content: View.Children<M, never>;
  header: PanelHeaderView<M>;
}>;
