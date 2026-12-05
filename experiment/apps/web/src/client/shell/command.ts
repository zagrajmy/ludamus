import { Effect, Option, Schema } from "effect";
import { Command } from "foldkit";

import { ThemeChoice } from "../../ui/theme.js";
import {
  ConsentChoice,
  applyTheme,
  consentStorageKey,
  readStorage,
  readStoredTheme,
  writeStorage,
} from "./browser.js";
import { ShellMessage } from "./message.js";

export const ReadStoredTheme = Command.define("ReadStoredTheme", {
  execute: readStoredTheme.pipe(
    Effect.map((theme) => ShellMessage.SucceededReadStoredTheme({ theme }))
  ),
  messages: [ShellMessage.SucceededReadStoredTheme],
});

export const ApplyTheme = Command.define("ApplyTheme", {
  args: { persist: Schema.Boolean, theme: ThemeChoice },
  execute: ({ persist, theme }) =>
    applyTheme({ persist, theme }).pipe(
      Effect.as(ShellMessage.AppliedTheme({ theme }))
    ),
  messages: [ShellMessage.AppliedTheme],
});

export const ReadStoredConsent = Command.define("ReadStoredConsent", {
  execute: readStorage(consentStorageKey).pipe(
    Effect.map((stored) =>
      ShellMessage.SucceededReadStoredConsent({
        isAnswered: Option.isSome(stored),
      })
    )
  ),
  messages: [ShellMessage.SucceededReadStoredConsent],
});

export const StoreConsent = Command.define("StoreConsent", {
  args: { choice: ConsentChoice },
  execute: ({ choice }) =>
    writeStorage(consentStorageKey, Option.some(choice)).pipe(
      Effect.as(ShellMessage.StoredConsent())
    ),
  messages: [ShellMessage.StoredConsent],
});
