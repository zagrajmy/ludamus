import { aboutRoutes } from "./about.js";
import { feedRoutes } from "./feed.js";
import type { Route } from "./page.js";
import { trackRoutes } from "./tracks.js";
import { venueRoutes } from "./venues.js";

export const routes: readonly Route[] = [
  ...aboutRoutes,
  ...feedRoutes,
  ...venueRoutes,
  ...trackRoutes,
];
