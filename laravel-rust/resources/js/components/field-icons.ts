import type { IconData } from "./Icon";

import {
  bookOpenMini,
  bookOpenOutline,
  exclamationTriangleMini,
  exclamationTriangleOutline,
  musicalNoteMini,
  musicalNoteOutline,
  tagMini,
  tagOutline,
  usersMini,
  usersOutline,
  wrenchMini,
  wrenchOutline,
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

/** The same icons in Heroicons' outline set, where Django renders `{% icon %}` without a variant. */
export const FIELD_OUTLINE_ICONS: Record<string, IconData> = {
  "book-open": bookOpenOutline,
  "exclamation-triangle": exclamationTriangleOutline,
  "musical-note": musicalNoteOutline,
  tag: tagOutline,
  users: usersOutline,
  wrench: wrenchOutline,
};
