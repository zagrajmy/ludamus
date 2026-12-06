import type { FormError } from "@zagrajmy/core/contracts";

import type { Translator } from "../../ui/i18n.js";

export const errorsFor = (
  errors: readonly FormError[],
  field: string,
  translator: Translator
) =>
  errors.flatMap((entry) =>
    entry.field === field ? [translator.t(entry.msgid, entry.vars)] : []
  );
