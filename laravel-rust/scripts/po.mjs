// Reads a gettext .po file the way Django's catalog is read: fuzzy and untranslated entries
// are left out, and a context joins its msgid with U+0004.

export class PoSyntaxError extends Error {
  constructor(line, reason) {
    super(`line ${line}: ${reason}`);
    this.name = "PoSyntaxError";
    this.line = line;
    this.reason = reason;
  }
}

const CONTEXT_SEPARATOR = "\u0004";

const KEYWORD_LINE =
  /^(?<keyword>msgctxt|msgid_plural|msgid|msgstr)(?:\[(?<index>\d+)\])?\s+(?<quoted>".*)$/u;

const STRING_LINE = /^".*$/u;

const ESCAPE_LETTERS = '\\"abfnrtv';

const ESCAPED_CHARACTERS = '\\"\u0007\b\f\n\r\t\v';

const unquote = (quoted, line) => {
  const trimmed = quoted.trimEnd();

  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) {
    throw new PoSyntaxError(line, `unterminated string ${trimmed}`);
  }

  const body = trimmed.slice(1, -1);
  let text = "";
  let position = 0;

  while (position < body.length) {
    const character = body.charAt(position);

    if (character === '"') {
      throw new PoSyntaxError(line, `unescaped quote in ${trimmed}`);
    }

    if (character !== "\\") {
      text += character;
      position += 1;
      continue;
    }

    const escaped = body.charAt(position + 1);
    const escapeIndex = escaped === "" ? -1 : ESCAPE_LETTERS.indexOf(escaped);

    if (escapeIndex < 0) {
      throw new PoSyntaxError(line, `unknown escape \\${escaped} in ${trimmed}`);
    }

    text += ESCAPED_CHARACTERS.charAt(escapeIndex);
    position += 2;
  }

  return text;
};

const emptyEntry = () => ({
  context: undefined,
  fuzzy: false,
  id: undefined,
  idPlural: undefined,
  translations: [],
});

const ENTRY_TEXT_KEY = {
  msgctxt: "context",
  msgid: "id",
  msgid_plural: "idPlural",
};

const appendTo = (entry, field, text) => {
  if (field.kind === "msgstr") {
    entry.translations[field.index] = (entry.translations[field.index] ?? "") + text;

    return;
  }

  const key = ENTRY_TEXT_KEY[field.kind];
  entry[key] = (entry[key] ?? "") + text;
};

const opensEntry = (field) => field.kind === "msgid" || field.kind === "msgctxt";

const isFuzzyFlagLine = (line) =>
  line.startsWith("#,") &&
  line
    .slice(2)
    .split(",")
    .some((flag) => flag.trim() === "fuzzy");

const fieldOf = (keyword, index) =>
  keyword === "msgstr"
    ? { index: index === undefined ? 0 : Number(index), kind: "msgstr" }
    : { kind: keyword };

const pluralFormsOf = (header) => {
  for (const line of header.split("\n")) {
    const separator = line.indexOf(":");

    if (separator > 0 && line.slice(0, separator).trim().toLowerCase() === "plural-forms") {
      return line.slice(separator + 1).trim();
    }
  }

  return "";
};

const catalogOf = (entries) => {
  const messages = {};
  const plurals = {};
  let pluralForms = "";

  for (const { context, fuzzy, id, idPlural, translations } of entries) {
    if (id === "" && context === undefined) {
      pluralForms = pluralFormsOf(translations[0] ?? "");
      continue;
    }

    const forms = Array.from(translations, (form) => form ?? "");

    if (fuzzy || id === undefined || forms.length === 0 || forms.some((form) => form === "")) {
      continue;
    }

    const key = context === undefined ? id : `${context}${CONTEXT_SEPARATOR}${id}`;

    if (idPlural === undefined) {
      messages[key] = forms[0] ?? "";
    } else {
      plurals[key] = forms;
    }
  }

  return { messages, pluralForms, plurals };
};

/**
 * @param {string} text
 * @returns {{
 *   messages: Record<string, string>,
 *   plurals: Record<string, string[]>,
 *   pluralForms: string,
 * }}
 * @throws {PoSyntaxError}
 */
export const parsePo = (text) => {
  const entries = [];
  let entry = emptyEntry();
  let field;

  const finish = () => {
    if (entry.id !== undefined) {
      entries.push(entry);
    }

    entry = emptyEntry();
    field = undefined;
  };

  for (const [offset, raw] of text.split(/\r?\n/u).entries()) {
    const line = raw.trim();
    const number = offset + 1;

    if (line === "") {
      if (entry.id !== undefined) {
        finish();
      }

      continue;
    }

    if (line.startsWith("#")) {
      if (entry.id !== undefined || line.startsWith("#~")) {
        finish();
      }

      if (isFuzzyFlagLine(line)) {
        entry.fuzzy = true;
      }

      continue;
    }

    const keyword = KEYWORD_LINE.exec(line);

    if (keyword !== null) {
      const next = fieldOf(keyword.groups.keyword, keyword.groups.index);

      if (opensEntry(next) && entry.id !== undefined) {
        finish();
      }

      const value = unquote(keyword.groups.quoted, number);

      field = next;
      appendTo(entry, field, value);
      continue;
    }

    if (STRING_LINE.test(line)) {
      if (field === undefined) {
        throw new PoSyntaxError(number, `string outside an entry: \`${line}\``);
      }

      appendTo(entry, field, unquote(line, number));
      continue;
    }

    throw new PoSyntaxError(number, `expected a keyword or a quoted string, got \`${line}\``);
  }

  finish();

  return catalogOf(entries);
};
