import {
  DESCRIPTION_KEY,
  helpKey,
} from "../../client/effect-ui/propose/fields.js";
import { initialWizard } from "../../client/effect-ui/propose/update.js";
import type { FieldView, ProposeFlags } from "../../client/propose/flags.js";
import { categoryOf } from "../../client/propose/model.js";

const KEY_OPENING = 'data-rich="';

const fillFrom = (
  options: Readonly<{
    html: string;
    position: number;
    rich: ReadonlyMap<string, string>;
  }>
): string => {
  const { html, position, rich } = options;
  const attribute = html.indexOf(KEY_OPENING, position);

  if (attribute === -1) {
    return html.slice(position);
  }

  const keyStart = attribute + KEY_OPENING.length;
  const keyEnd = html.indexOf('"', keyStart);
  const tagEnd = html.indexOf(">", keyEnd);
  const filled = rich.get(html.slice(keyStart, keyEnd));
  const isEmpty = html.startsWith("></div>", tagEnd);
  const inserted = filled !== undefined && isEmpty ? filled : "";

  return `${html.slice(position, tagEnd + 1)}${inserted}${fillFrom({ html, position: tagEnd + 1, rich })}`;
};

export const fillRichHtml = (html: string, rich: ReadonlyMap<string, string>) =>
  fillFrom({ html, position: 0, rich });

const helpEntries = (prefix: string, fields: readonly FieldView[]) =>
  fields.flatMap((field): readonly (readonly [string, string])[] =>
    field.helpHtml === ""
      ? []
      : [[helpKey(`id_${prefix}_${field.slug}`), field.helpHtml]]
  );

export const proposeRichHtml = (flags: ProposeFlags) => {
  const { categoryId } = initialWizard(flags);

  const category = categoryOf({ categoryId, flags });

  return new Map<string, string>([
    [DESCRIPTION_KEY, flags.descriptionHtml],
    ...helpEntries("personal", flags.personalFields),
    ...helpEntries("session", category?.sessionFields ?? []),
  ]);
};
