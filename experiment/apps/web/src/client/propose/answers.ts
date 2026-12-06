import type { FieldAnswer } from "@zagrajmy/core/contracts";
import { Predicate } from "effect";

import type { PostedForm } from "./model.js";

export const answersToPosted = (
  answers: Readonly<Record<string, FieldAnswer>>
): PostedForm =>
  Object.fromEntries(
    Object.entries(answers).map(([key, value]) => {
      if (Predicate.isString(value)) {
        return [key, [value]];
      }

      if (Predicate.isBoolean(value)) {
        return [key, value ? ["true"] : []];
      }

      return [key, value];
    })
  );
