import {
  DESCRIPTION_KEY,
  helpKey,
} from "../../client/effect-ui/propose/fields.js";
import { initialWizard } from "../../client/effect-ui/propose/update.js";
import type { FieldView, ProposeFlags } from "../../client/propose/flags.js";
import { categoryOf } from "../../client/propose/model.js";

const helpEntries = (prefix: string, fields: readonly FieldView[]) =>
  fields.flatMap((field): readonly (readonly [string, string])[] =>
    field.helpHtml === ""
      ? []
      : [[helpKey(`id_${prefix}_${field.slug}`), field.helpHtml]]
  );

export const proposeRawFragments = (flags: ProposeFlags) => {
  const { categoryId } = initialWizard(flags);

  const category = categoryOf({ categoryId, flags });

  return new Map<string, string>([
    [DESCRIPTION_KEY, flags.descriptionHtml],
    ...helpEntries("personal", flags.personalFields),
    ...helpEntries("session", category?.sessionFields ?? []),
  ]);
};
