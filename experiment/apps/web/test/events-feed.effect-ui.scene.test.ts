import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  CopyShareLink,
  EventsFeed,
  EventsFeedMessage,
  WaitBeforeCopyReset,
} from "../src/client/effect-ui/pages/events-feed.js";
import { EncounterAttendance } from "../src/client/events-feed/cards.js";
import type { EventsFeedFlags } from "../src/client/events-feed/flags.js";
import { encounterCard, eventCard, feedFlags, feedItem } from "./fixtures.js";

const shareButton = HtmlLocator.role("button", { name: /\/e\/FEED01\//u });

const status = HtmlLocator.role("status");

const feed = (overrides: Partial<EventsFeedFlags> = {}) =>
  HtmlScene.make(EventsFeed, { feed: feedFlags(overrides), locale: "en" });

const heading = (name: string) => HtmlLocator.role("heading", { name });

const cardLink = (name: RegExp) => HtmlLocator.role("link", { name });

const inCard = (name: RegExp, text: string) =>
  Locator.inside(cardLink(name), Locator.text(text));

describe("events feed on effect/ui", () => {
  it.effect(
    "an empty sphere says nothing is scheduled instead of drawing empty Upcoming and Past sections",
    () =>
      Effect.gen(function* emptySphere() {
        const scene = yield* feed();

        scene
          .expect(Locator.text("Nothing scheduled yet"))
          .toExist()
          .expect(heading("Upcoming"))
          .toBeAbsent()
          .expect(heading("Past"))
          .toBeAbsent()
          .expect(HtmlLocator.role("link", { name: "Create Encounter" }))
          .toBeAbsent();
      })
  );

  it.effect(
    "only past items still head the grid with Upcoming and say nothing is coming up",
    () =>
      Effect.gen(function* onlyPast() {
        const scene = yield* feed({ past: [feedItem.event(eventCard())] });

        scene
          .expect(heading("Upcoming"))
          .toExist()
          .expect(Locator.text("Nothing coming up."))
          .toExist()
          .expect(heading("Past"))
          .toExist();
      })
  );

  it.effect("an event card links to its page and counts its sessions", () =>
    Effect.gen(function* eventCardLink() {
      const scene = yield* feed({
        upcoming: [feedItem.event(eventCard({ sessionCount: 1 }))],
      });

      const harvest = /Harvest Convention/u;

      scene
        .expect(
          Locator.inside(cardLink(harvest), heading("Harvest Convention"))
        )
        .toExist()
        .expect(inCard(harvest, "1 session"))
        .toExist()
        .expect(inCard(harvest, "Nov 9, 2031, 1 p.m. – 6 p.m."))
        .toExist()
        .expect(cardLink(harvest))
        .toHaveAttribute("href", "/event/harvest-convention/");
    })
  );

  it.effect(
    "an encounter card links to its share page and counts spots, not sessions",
    () =>
      Effect.gen(function* encounterCardLink() {
        const scene = yield* feed({
          upcoming: [feedItem.encounter(encounterCard())],
        });

        const tactics = /Late Night Tactics/u;

        scene
          .expect(cardLink(tactics))
          .toHaveAttribute("href", "/e/FEED01/")
          .expect(inCard(tactics, "4 spots left"))
          .toExist()
          .expect(inCard(tactics, "Hosted by Tester"))
          .toExist()
          .expect(
            Locator.inside(
              cardLink(tactics),
              Locator.text("session", { exact: false })
            )
          )
          .toBeAbsent()
          .expect(inCard(tactics, "Link only"))
          .toBeAbsent();
      })
  );

  it.effect("a past encounter counts who came", () =>
    Effect.gen(function* pastEncounter() {
      const scene = yield* feed({
        past: [
          feedItem.encounter(
            encounterCard({
              attendance: EncounterAttendance.Attending({ count: 0 }),
            })
          ),
        ],
      });

      scene
        .expect(Locator.text("0 attending"))
        .toExist()
        .expect(Locator.text("left", { exact: false }))
        .toBeAbsent();
    })
  );

  it.effect(
    "marks a link-only event for managers and hides the mark from everyone else",
    () =>
      Effect.gen(function* linkOnlyMark() {
        const unlisted = feedItem.event(
          eventCard({
            isLinkOnly: true,
            name: "Crew Sneak Peek",
            slug: "crew-sneak-peek",
          })
        );

        const manager = yield* feed({ showHidden: true, upcoming: [unlisted] });

        manager.expect(Locator.text("Link only")).toExist();

        const visitor = yield* feed({
          showHidden: false,
          upcoming: [unlisted],
        });

        visitor.expect(Locator.text("Link only")).toBeAbsent();
      })
  );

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
