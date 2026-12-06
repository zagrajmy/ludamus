import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { islandStateId } from "../src/client/effect-ui/shell/islands.js";
import type { IslandName } from "../src/client/effect-ui/shell/islands.js";
import { EffectUiPage } from "../src/server/effect-ui/page.js";
import { renderEffectUiDocument } from "../src/server/effect-ui/render.js";
import type { EffectUiAssets } from "../src/server/effect-ui/render.js";
import { feedFlags, player, shellFlags } from "./fixtures.js";

const entry = (name: string) => ({
  entryScript: `/assets/eui-${name}.js`,
  modulePreloads: ["/assets/hydrate.js"],
  stylesheets: ["/assets/styles.css"],
});

const assets: EffectUiAssets = {
  about: entry("about"),
  "event-page": entry("event-page"),
  "events-feed": entry("events-feed"),
  panel: entry("panel"),
  task: entry("task"),
  landing: entry("landing"),
  static: entry("static"),
  propose: entry("propose"),
};

const about = EffectUiPage.About({
  flags: {
    contactEmail: "kontakt@zagrajmy.net",
    conventions: [],
    eventCount: 3,
    sessionCount: 12,
  },
});

const filledSlot = (html: string, island: IslandName) =>
  new RegExp(`data-island="${island}"><!--\\[`, "u").test(html);

const hasState = (html: string, island: IslandName) =>
  html.includes(`id="${islandStateId(island)}"`);

describe("Effect UI document", () => {
  it.effect(
    "the about page ships only the theme island to a signed-out visitor",
    () =>
      Effect.gen(function* aboutForVisitor() {
        const html = yield* renderEffectUiDocument({
          assets,
          page: about,
          shell: shellFlags(),
        });

        expect(filledSlot(html, "theme")).toBe(true);
        expect(hasState(html, "theme")).toBe(true);
        expect(hasState(html, "viewer-menus")).toBe(false);
        expect(hasState(html, "flashes")).toBe(false);
        expect(hasState(html, "consent")).toBe(false);
        expect(hasState(html, "page")).toBe(false);
        expect(html).toContain('data-entry="/assets/eui-about.js"');
      })
  );

  it.effect("the landing ships the behaviour island and both audiences", () =>
    Effect.gen(function* landingForVisitor() {
      const html = yield* renderEffectUiDocument({
        assets,
        page: EffectUiPage.Landing({
          flags: {
            contactEmail: "kontakt@zagrajmy.net",
            conventions: [],
            encounters: [],
            encountersEnabled: false,
            showcaseUrl: "https://kapitularz.zagrajmy.net/",
            stats: { events: 7, sessions: 41 },
          },
        }),
        shell: shellFlags({ isRootSphere: true }),
      });

      expect(filledSlot(html, "page")).toBe(true);
      expect(hasState(html, "page")).toBe(true);
      expect(html).toContain('id="aud-gracz"');
      expect(html).not.toContain("{{");
      expect(html).toContain('data-entry="/assets/eui-landing.js"');
    })
  );

  it.effect("a content page splices the stored document in place", () =>
    Effect.gen(function* contentPage() {
      const html = yield* renderEffectUiDocument({
        assets,
        page: EffectUiPage.ContentPage({
          flags: {
            documentHtml: "<h1>Polityka</h1><p>Treść</p>",
            slug: "privacy-policy",
          },
        }),
        shell: shellFlags(),
      });

      expect(html).toMatch(
        /<div[^>]*data-raw-html="document"[^>]*><h1>Polityka<\/h1><p>Treść<\/p><\/div>/u
      );
      expect(hasState(html, "page")).toBe(false);
      expect(html).toContain('data-entry="/assets/eui-static.js"');
    })
  );

  it.effect("not-found carries its own title and ships no page island", () =>
    Effect.gen(function* notFound() {
      const html = yield* renderEffectUiDocument({
        assets,
        page: EffectUiPage.NotFound({ flags: { path: "/nope" } }),
        shell: shellFlags(),
      });

      expect(html).toContain("<title>Page Not Found");
      expect(hasState(html, "page")).toBe(false);
      expect(html).toContain('data-entry="/assets/eui-static.js"');
    })
  );

  it.effect(
    "the feed fills every island a signed-in player with a flash and analytics needs",
    () =>
      Effect.gen(function* feedForPlayer() {
        const html = yield* renderEffectUiDocument({
          assets,
          page: EffectUiPage.EventsFeed({ flags: feedFlags() }),
          shell: shellFlags({
            analyticsEnabled: true,
            flashes: [{ id: "saved", level: "success", text: "Saved." }],
            viewer: Option.some(player),
          }),
        });

        for (const island of [
          "consent",
          "flashes",
          "page",
          "theme",
          "viewer-menus",
        ] as const) {
          expect(filledSlot(html, island)).toBe(true);
          expect(hasState(html, island)).toBe(true);
        }

        expect(html).toContain('data-entry="/assets/eui-events-feed.js"');
      })
  );
});
