export type JsonRecord = { [key: string]: Json };
export type Json = Json[] | JsonRecord | boolean | number | string | null | undefined;

export const isText = (value: Json): value is string => typeof value === "string";

export const isNumber = (value: Json): value is number => typeof value === "number";

export const isRecord = (value: Json): value is JsonRecord =>
  typeof value === "object" && value !== null;

/** The JSON a page embeds in the element `selector` names; an empty object without one. */
export const embeddedJson = (selector: string, root: ParentNode = document) =>
  JSON.parse(root.querySelector(selector)?.textContent ?? "{}");
