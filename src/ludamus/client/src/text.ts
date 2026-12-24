const COMBINING_MARKS = /[̀-ͯ]/g;

const NON_DECOMPOSING_MAP = new Map(
  Object.entries({
    æ: "ae",
    đ: "d",
    ħ: "h",
    ı: "i",
    ł: "l",
    ø: "o",
    œ: "oe",
    ß: "ss",
  }),
);

/** Lowercase and strip diacritics, for comparing what a person typed. */
const normalizeText = (value: string) =>
  value
    .toLowerCase()
    .replaceAll(/[łøđħıœæß]/g, (char) => NON_DECOMPOSING_MAP.get(char) ?? char)
    .normalize("NFD")
    .replaceAll(COMBINING_MARKS, "");

export { normalizeText };
