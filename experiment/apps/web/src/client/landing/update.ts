import { Option } from "effect";
import type { Update } from "foldkit";
import { modifyFields } from "foldkit/struct";

import {
  ClearContactCopied,
  CopyContactEmail,
  CopyShareLink,
  ReplaceAudienceHash,
  WaitBeforeShareReset,
} from "./command.js";
import { LandingMessage } from "./message.js";
import { actCount, audienceForHash } from "./model.js";
import type { LandingModel } from "./model.js";

type Return = Update.Return<LandingModel, LandingMessage>;

export const updateLanding = (
  model: LandingModel,
  message: LandingMessage
): Return =>
  LandingMessage.match<Return>(message, {
    AdvancedAct: () => ({
      model: modifyFields(model, {
        act: (act) => (model.isActAutoplaying ? (act % actCount) + 1 : act),
      }),
    }),
    ChangedAct: ({ act }) => ({
      model: modifyFields(model, {
        act: () => act,
        isActAutoplaying: () => false,
      }),
    }),
    ChangedAudience: ({ audience }) => ({
      commands: [ReplaceAudienceHash({ audience })],
      model: modifyFields(model, { audience: () => audience }),
    }),
    ClearedContactCopied: () => ({
      model: modifyFields(model, { isContactCopied: () => false }),
    }),
    ClearedShareCopied: ({ shareCode }) => ({
      model: Option.contains(model.copiedShareCode, shareCode)
        ? modifyFields(model, { copiedShareCode: () => Option.none() })
        : model,
    }),
    ClickedCopyShareLink: ({ shareCode }) => ({
      commands: [CopyShareLink({ shareCode })],
      model,
    }),
    ClickedCopyContact: () => ({
      commands: [CopyContactEmail({ email: model.contactEmail })],
      model,
    }),
    CompletedChoreography: () => ({
      model: modifyFields(model, { isChoreographyDone: () => true }),
    }),
    FailedCopyContact: () => ({ model }),
    FailedCopyShareLink: () => ({ model }),
    ReadLocationHash: ({ hash }) =>
      hash === "" || audienceForHash(hash) === "players"
        ? {
            model: modifyFields(model, {
              audience: () => audienceForHash(hash),
            }),
          }
        : { model },
    ReplacedAudienceHash: () => ({ model }),
    SucceededCopyShareLink: ({ shareCode }) => ({
      commands: [WaitBeforeShareReset({ shareCode })],
      model: modifyFields(model, {
        copiedShareCode: () => Option.some(shareCode),
      }),
    }),
    SucceededCopyContact: () => ({
      commands: [ClearContactCopied()],
      model: modifyFields(model, { isContactCopied: () => true }),
    }),
  });
