import type { IconData } from "./Icon";

import {
  bookOpenMini,
  exclamationTriangleMini,
  musicalNoteMini,
  tagMini,
  usersMini,
  wrenchMini,
} from "./icons";

/** The Heroicons organizers can give a session field, by the name Django stores. */
export const FIELD_ICONS: Record<string, IconData> = {
  "book-open": bookOpenMini,
  "exclamation-triangle": exclamationTriangleMini,
  "musical-note": musicalNoteMini,
  tag: tagMini,
  users: usersMini,
  wrench: wrenchMini,
};
