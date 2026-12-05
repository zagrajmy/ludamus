import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import {
  CopyShareLink,
  EventsFeed,
  EventsFeedMessage,
  WaitBeforeCopyReset,
} from "../src/client/effect-ui/events-feed.js";
import { encounterCard, feedFlags, feedItem } from "./fixtures.js";

const shareButton = HtmlLocator.role("button", { name: /\/e\/FEED01\//u });

const status = HtmlLocator.role("status");

describe("events feed on effect/ui", () => {
  it.effect(
    "the organizer copies the share link and sees it confirmed until the reset",
    () =>
      Effect.gen(function* organizerCopiesShareLink() {
        const scene = yield* HtmlScene.make(EventsFeed, {
          feed: feedFlags({
            upcoming: [
              feedItem.encounter(
                encounterCard({ isMine: true, organizerName: Option.none() })
              ),
            ],
          }),
          locale: "en",
        });

        scene
          .click(shareButton)
          .expectExact(CopyShareLink)
          .resolve(
            CopyShareLink,
            EventsFeedMessage.SucceededCopyShareLink({ shareCode: "FEED01" })
          )
          .expect(status)
          .toHaveText("Copied!")
          .resolve(
            WaitBeforeCopyReset,
            EventsFeedMessage.CompletedWaitBeforeCopyReset({
              shareCode: "FEED01",
            })
          )
          .expect(status)
          .toHaveText("");
      })
  );
});
