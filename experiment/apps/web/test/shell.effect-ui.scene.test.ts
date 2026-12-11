import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import {
  ConsentBanner,
  ConsentBannerMessage,
  ReadStoredConsent,
  StoreConsent,
} from "../src/client/effect-ui/shell/consent-banner.js";
import { Flashes } from "../src/client/effect-ui/shell/flashes.js";
import {
  ApplyTheme,
  ReadStoredTheme,
  ThemeSwitcher,
  ThemeSwitcherMessage,
} from "../src/client/effect-ui/shell/theme-switcher.js";
import { ViewerMenus } from "../src/client/effect-ui/shell/viewer-menus.js";
import type { ShellFlags, ShellViewer } from "../src/client/shell/flags.js";
import { EffectUiPage } from "../src/server/effect-ui/page.js";
import { PageDocument } from "../src/server/effect-ui/render.js";
import { manager, player, shellFlags } from "./fixtures.js";

const about = EffectUiPage.About({
  flags: {
    contactEmail: "kontakt@zagrajmy.net",
    conventions: [],
    eventCount: 3,
    sessionCount: 12,
  },
});

const pageDocument = (shell: ShellFlags) =>
  HtmlScene.make(PageDocument, { page: about, shell });

const viewerMenus = (shell: ShellFlags, viewer: ShellViewer) =>
  HtmlScene.make(ViewerMenus, {
    links: shell.links,
    locale: shell.locale,
    notifications: shell.notifications,
    viewer,
  });

const accountMenu = HtmlLocator.role("button", { name: "Account menu" });

const link = (name: string) => HtmlLocator.role("link", { name });

const footerLink = (name: string) =>
  Locator.inside(HtmlLocator.role("contentinfo"), link(name));

const radio = (name: string) => HtmlLocator.role("radio", { name });

describe("navbar by viewer on effect/ui", () => {
  it.effect(
    "a signed-out visitor gets a Log in link that returns them here, and no account menu",
    () =>
      Effect.gen(function* signedOutVisitor() {
        const scene = yield* pageDocument(shellFlags());

        scene
          .expect(link("Log in"))
          .toHaveAttribute(
            "href",
            "/crowd/auth0/do/login?next=http%3A%2F%2Fcrew.localhost%3A8000%2F"
          )
          .expect(accountMenu)
          .toBeAbsent();
      })
  );

  it.effect(
    "a signed-in player opens the account menu and sees the dashboard and logout, but no panel",
    () =>
      Effect.gen(function* signedInPlayer() {
        const scene = yield* viewerMenus(shellFlags(), player);

        scene
          .expect(accountMenu)
          .toHaveAttribute("aria-expanded", "false")
          .click(accountMenu)
          .expect(accountMenu)
          .toHaveAttribute("aria-expanded", "true")
          .expect(link("Your dashboard"))
          .toHaveAttribute("href", "http://localhost:8000/dashboard/")
          .expect(link("Log out"))
          .toHaveAttribute("href", "/crowd/auth0/do/logout")
          .expect(link("Panel"))
          .toBeAbsent();
      })
  );

  it.effect("Escape closes the open account menu", () =>
    Effect.gen(function* escapeClosesMenu() {
      const scene = yield* viewerMenus(shellFlags(), player);

      scene
        .click(accountMenu)
        .keydown(accountMenu, "Escape")
        .expect(accountMenu)
        .toHaveAttribute("aria-expanded", "false");
    })
  );

  it.effect("a sphere manager also gets the panel link", () =>
    Effect.gen(function* sphereManager() {
      const shell = shellFlags();

      const scene = yield* viewerMenus(
        { ...shell, links: { ...shell.links, panel: Option.some("/panel/") } },
        manager
      );

      scene
        .click(accountMenu)
        .expect(link("Panel"))
        .toHaveAttribute("href", "/panel/");
    })
  );

  it.effect(
    "a sphere other than the root links its own name; the root sphere shows only the brand",
    () =>
      Effect.gen(function* sphereLink() {
        const sphere = yield* pageDocument(shellFlags());

        sphere
          .expect(link("Crew Sphere"))
          .toHaveAttribute("href", "http://crew.localhost:8000/");

        const root = yield* pageDocument(shellFlags({ isRootSphere: true }));

        root.expect(link("Crew Sphere")).toBeAbsent();
      })
  );
});

describe("footer on effect/ui", () => {
  it.effect(
    "links the documents, the root domain's about page and the AGPL source",
    () =>
      Effect.gen(function* footerLinks() {
        const scene = yield* pageDocument(shellFlags());

        scene
          .expect(footerLink("Privacy Policy"))
          .toHaveAttribute("href", "/privacy-policy/")
          .expect(footerLink("Terms of Service"))
          .toHaveAttribute("href", "/terms-of-service/")
          .expect(footerLink("About Zagrajmy"))
          .toHaveAttribute("href", "http://localhost:8000/about/")
          .expect(footerLink("Source code"))
          .toHaveAttribute("href", "https://github.com/zagrajmy/ludamus")
          .expect(footerLink("AGPL-3.0"))
          .toHaveAttribute(
            "href",
            "https://github.com/zagrajmy/ludamus/blob/main/LICENSE"
          );
      })
  );
});

describe("theme switcher on effect/ui", () => {
  it.effect("choosing a theme checks its radio and applies it", () =>
    Effect.gen(function* chooseTheme() {
      const scene = yield* HtmlScene.make(ThemeSwitcher, { locale: "en" });

      scene
        .resolve(
          ReadStoredTheme,
          ThemeSwitcherMessage.SucceededReadStoredTheme({ theme: "system" })
        )
        .expect(radio("light"))
        .toBeChecked(false)
        .change(radio("light"), "light")
        .expectExact(ApplyTheme)
        .resolve(ApplyTheme, ThemeSwitcherMessage.AppliedTheme())
        .expect(radio("light"))
        .toBeChecked()
        .expect(radio("system"))
        .toBeChecked(false);
    })
  );

  it.effect(
    "a colour-scheme change before the stored theme is read does not override it",
    () =>
      Effect.gen(function* beforeStoredTheme() {
        const steps = yield* Story.make(ThemeSwitcher, { locale: "en" });

        steps
          .keepPending(ReadStoredTheme)
          .send(ThemeSwitcherMessage.ChangedSystemColorScheme())
          .expectExact(ReadStoredTheme)
          .resolve(
            ReadStoredTheme,
            ThemeSwitcherMessage.SucceededReadStoredTheme({ theme: "dark" })
          )
          .expectNone();
      })
  );

  it.effect(
    "follows the system once the stored theme is known to be system",
    () =>
      Effect.gen(function* followsSystem() {
        const steps = yield* Story.make(ThemeSwitcher, { locale: "en" });

        steps
          .resolve(
            ReadStoredTheme,
            ThemeSwitcherMessage.SucceededReadStoredTheme({ theme: "system" })
          )
          .send(ThemeSwitcherMessage.ChangedSystemColorScheme())
          .expectExact(ApplyTheme)
          .resolve(ApplyTheme, ThemeSwitcherMessage.AppliedTheme());
      })
  );

  it.effect("ignores the system once a manual theme is stored", () =>
    Effect.gen(function* ignoresSystem() {
      const steps = yield* Story.make(ThemeSwitcher, { locale: "en" });

      steps
        .resolve(
          ReadStoredTheme,
          ThemeSwitcherMessage.SucceededReadStoredTheme({ theme: "dark" })
        )
        .send(ThemeSwitcherMessage.ChangedSystemColorScheme())
        .expectNone();
    })
  );
});

describe("consent banner on effect/ui", () => {
  const banner = HtmlLocator.role("region", { name: "Cookie consent" });

  it.effect("answering the banner stores the choice and hides it", () =>
    Effect.gen(function* answerBanner() {
      const scene = yield* HtmlScene.make(ConsentBanner, { locale: "en" });

      scene
        .resolve(
          ReadStoredConsent,
          ConsentBannerMessage.SucceededReadStoredConsent({ isAnswered: false })
        )
        .expect(banner)
        .toExist()
        .click(HtmlLocator.role("button", { name: "No cookies!" }))
        .expectExact(StoreConsent)
        .resolve(StoreConsent, ConsentBannerMessage.StoredConsent())
        .expect(banner)
        .toBeAbsent();
    })
  );

  it.effect("a visitor who already answered never sees it again", () =>
    Effect.gen(function* answeredBefore() {
      const scene = yield* HtmlScene.make(ConsentBanner, { locale: "en" });

      scene
        .resolve(
          ReadStoredConsent,
          ConsentBannerMessage.SucceededReadStoredConsent({ isAnswered: true })
        )
        .expect(banner)
        .toBeAbsent();
    })
  );
});

describe("flashes on effect/ui", () => {
  it.effect("dismissing a flash removes it and keeps the others", () =>
    Effect.gen(function* dismissFlash() {
      const scene = yield* HtmlScene.make(Flashes, {
        flashes: [
          { id: "saved", level: "success", text: "Saved." },
          { id: "careful", level: "warning", text: "Check the date." },
        ],
        locale: "en",
      });

      scene
        .expect(HtmlLocator.role("status"))
        .toHaveText(/Saved\./u)
        .click(
          Locator.inside(
            HtmlLocator.role("status"),
            HtmlLocator.role("button", { name: "Dismiss" })
          )
        )
        .expect(HtmlLocator.role("status"))
        .toBeAbsent()
        .expect(HtmlLocator.role("alert"))
        .toHaveText(/Check the date\./u);
    })
  );
});
