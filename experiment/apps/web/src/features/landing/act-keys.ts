import { Option } from "effect";

import { LandingMessage } from "../../client/landing/message.js";

export const actForKey = (key: string) =>
  /^[1-6]$/u.test(key)
    ? Option.some(LandingMessage.ChangedAct({ act: Number(key) }))
    : Option.none();
