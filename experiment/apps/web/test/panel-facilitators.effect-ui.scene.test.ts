import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import {
  DeleteFacilitator,
  FacilitatorFiltersForm,
  FacilitatorFiltersMessage,
  FacilitatorTools,
  FacilitatorToolsMessage,
  LoadFilteredList,
  SyncSelection,
} from "../src/client/effect-ui/pages/panel-facilitators.js";
import { PanelOpener } from "../src/client/effect-ui/shell/panel-opener.js";
import {
  LoadPanelPage,
  PanelSidebar,
  PanelSidebarMessage,
  ReadStoredCategories,
  SIDEBAR_EVENT,
  StoreCategory,
  ToggleFold,
} from "../src/client/effect-ui/shell/panel-sidebar.js";
import type { FacilitatorsFlags } from "../src/client/panel/facilitators/flags.js";
import { PanelPageFlags } from "../src/client/panel/flags.js";
import type { ShellFlags } from "../src/client/shell/flags.js";
import { EffectUiPage } from "../src/server/effect-ui/page.js";
import { PageDocument } from "../src/server/effect-ui/render.js";
import { manager, shellFlags } from "./fixtures.js";
import { facilitatorsFlags, panelChrome } from "./panel.effect-ui.fixtures.js";

const shell = (): ShellFlags => shellFlags({ viewer: Option.some(manager) });

const facilitatorsPage = (flags: FacilitatorsFlags) =>
  HtmlScene.make(PageDocument, {
    page: EffectUiPage.Panel({
      chrome: panelChrome(),
      page: PanelPageFlags.Facilitators({ flags }),
    }),
    shell: shell(),
  });

const button = (name: string) => HtmlLocator.role("button", { name });

const link = (name: string) => HtmlLocator.role("link", { name });

const tab = (name: string) => HtmlLocator.role("tab", { name });

const sidebar = () =>
  HtmlScene.make(PanelSidebar, { chrome: panelChrome() }).pipe(
    Effect.map((scene) =>
      scene.resolve(
        ReadStoredCategories,
        PanelSidebarMessage.LoadedStoredCategories({ collapsed: [] })
      )
    )
  );

describe("panel facilitators page on effect/ui", () => {
  it.effect(
    "lists each facilitator with a name link, a row checkbox, edit and delete",
    () =>
      Effect.gen(function* listRows() {
        const scene = yield* facilitatorsPage(facilitatorsFlags());

        scene
          .expect(link("Wanda Frost"))
          .toHaveAttribute(
            "href",
            "/panel/event/autumn-open/facilitators/wanda-frost/"
          )
          .expect(HtmlLocator.role("checkbox", { name: "Select Wanda Frost" }))
          .toExist()
          .expect(
            HtmlLocator.role("checkbox", { name: "Select all facilitators" })
          )
          .toExist()
          .expect(button("Delete Ada McCall"))
          .toExist()
          .expect(link("Edit"))
          .toExist();
      })
  );

  it.effect("marks the List tab as the current one among the five tabs", () =>
    Effect.gen(function* tabs() {
      const scene = yield* facilitatorsPage(facilitatorsFlags());

      scene
        .expect(tab("List"))
        .toHaveAttribute("aria-selected", "true")
        .expect(tab("Bin"))
        .toHaveAttribute("aria-selected", "false")
        .expect(tab("Bin"))
        .toHaveAttribute("href", "/panel/event/autumn-open/facilitators/bin/");
    })
  );

  it.effect("names the sort order on the column headers", () =>
    Effect.gen(function* sortHeaders() {
      const scene = yield* facilitatorsPage(
        facilitatorsFlags({
          filters: {
            accreditation: "",
            organizer: "",
            search: "",
            sort: "-sessions",
          },
        })
      );

      scene
        .expect(HtmlLocator.role("columnheader", { name: "Sessions" }))
        .toHaveAttribute("aria-sort", "descending")
        .expect(HtmlLocator.role("columnheader", { name: "Display Name" }))
        .toHaveAttribute("aria-sort", "none");
    })
  );

  it.effect(
    "an empty event offers the first facilitator, not a filter bar",
    () =>
      Effect.gen(function* emptyEvent() {
        const scene = yield* facilitatorsPage(facilitatorsFlags({ rows: [] }));

        scene
          .expect(Locator.text("No facilitators yet."))
          .toExist()
          .expect(link("New Facilitator"))
          .toHaveCount(2)
          .expect(button("Delete"))
          .toBeAbsent();
      })
  );

  it.effect(
    "a filter nobody matches offers the way back to every facilitator",
    () =>
      Effect.gen(function* noMatches() {
        const scene = yield* facilitatorsPage(
          facilitatorsFlags({
            filters: {
              accreditation: "",
              organizer: "",
              search: "zzz",
              sort: "",
            },
            rows: [],
          })
        );

        scene
          .expect(Locator.text("No facilitators match your filters."))
          .toExist()
          .expect(link("Clear filters"))
          .toHaveAttribute("href", "/panel/event/autumn-open/facilitators/");
      })
  );

  it.effect("the header offers a new facilitator and names the event", () =>
    Effect.gen(function* header() {
      const scene = yield* HtmlScene.make(PageDocument, {
        page: EffectUiPage.Panel({
          chrome: panelChrome(),
          page: PanelPageFlags.Facilitators({ flags: facilitatorsFlags() }),
        }),
        shell: shell(),
      });

      scene
        .expect(HtmlLocator.role("heading", { name: "Facilitators" }))
        .toExist()
        .expect(link("New Facilitator"))
        .toHaveAttribute(
          "href",
          "/panel/event/autumn-open/facilitators/create/"
        );
    })
  );
});

describe("panel facilitators filters on effect/ui", () => {
  const props = {
    filters: { accreditation: "", organizer: "", search: "", sort: "-name" },
    listPath: "/panel/event/autumn-open/facilitators/",
    locale: "en",
  } as const;

  it.effect(
    "choosing an accreditation loads the list filtered by it, keeping the sort",
    () =>
      Effect.gen(function* chooseAccreditation() {
        const steps = yield* Story.make(FacilitatorFiltersForm, props);

        steps
          .send(
            FacilitatorFiltersMessage.ChangedAccreditation({ value: "guest" })
          )
          .expectExact(
            LoadFilteredList.make({
              href: "/panel/event/autumn-open/facilitators/?sort=-name&search=&accreditation=guest&organizer=",
            })
          )
          .resolve(LoadFilteredList, FacilitatorFiltersMessage.LeftPage());
      })
  );

  it.effect(
    "typing in the search box waits for Enter before loading anything",
    () =>
      Effect.gen(function* typeSearch() {
        const steps = yield* Story.make(FacilitatorFiltersForm, props);

        steps
          .send(FacilitatorFiltersMessage.ChangedSearch({ value: "wan" }))
          .expectNone()
          .send(FacilitatorFiltersMessage.SubmittedFilters())
          .expectExact(
            LoadFilteredList.make({
              href: "/panel/event/autumn-open/facilitators/?sort=-name&search=wan&accreditation=&organizer=",
            })
          )
          .resolve(LoadFilteredList, FacilitatorFiltersMessage.LeftPage());
      })
  );

  it.effect("the search box shows what the URL already filters by", () =>
    Effect.gen(function* showsSearch() {
      const scene = yield* HtmlScene.make(FacilitatorFiltersForm, {
        ...props,
        filters: { ...props.filters, search: "ada" },
      });

      scene
        .expect(HtmlLocator.label("Search"))
        .toHaveValue("ada")
        .expect(link("Clear"))
        .toHaveAttribute("href", "/panel/event/autumn-open/facilitators/");
    })
  );
});

describe("panel facilitator tools on effect/ui", () => {
  const props = {
    eventSlug: "autumn-open",
    listPath: "/panel/event/autumn-open/facilitators/",
    locale: "en",
  } as const;

  it.effect("confirming a delete runs it for the row that was clicked", () =>
    Effect.gen(function* confirmDelete() {
      const steps = yield* Story.make(FacilitatorTools, props);

      steps
        .send(
          FacilitatorToolsMessage.ClickedDelete({
            name: "Wanda Frost",
            slug: "wanda-frost",
          })
        )
        .expectNone()
        .send(FacilitatorToolsMessage.ConfirmedDelete())
        .expectExact(
          DeleteFacilitator.make({
            eventSlug: "autumn-open",
            facilitatorSlug: "wanda-frost",
            locale: "en",
            next: "/panel/event/autumn-open/facilitators/",
          })
        )
        .resolve(DeleteFacilitator, FacilitatorToolsMessage.LeftPage());
    })
  );

  it.effect(
    "cancelling the confirmation deletes nothing, even if confirmed after",
    () =>
      Effect.gen(function* cancelDelete() {
        const steps = yield* Story.make(FacilitatorTools, props);

        steps
          .send(
            FacilitatorToolsMessage.ClickedDelete({
              name: "Wanda Frost",
              slug: "wanda-frost",
            })
          )
          .send(FacilitatorToolsMessage.CancelledDelete())
          .send(FacilitatorToolsMessage.ConfirmedDelete())
          .expectNone();
      })
  );

  it.effect(
    "a selection change re-reads the boxes rather than trusting a count",
    () =>
      Effect.gen(function* selection() {
        const steps = yield* Story.make(FacilitatorTools, props);

        steps
          .send(
            FacilitatorToolsMessage.ChangedSelection({
              checked: true,
              isAll: true,
            })
          )
          .expectExact(SyncSelection.make({ checked: true, isAll: true }))
          .resolve(SyncSelection, FacilitatorToolsMessage.SyncedSelection());
      })
  );

  it.effect("shows nothing until a delete is asked for", () =>
    Effect.gen(function* quiet() {
      const scene = yield* HtmlScene.make(FacilitatorTools, props);

      scene.expect(HtmlLocator.role("alertdialog")).toBeAbsent();
    })
  );
});

describe("panel sidebar on effect/ui", () => {
  it.effect(
    "collapsing a category hides its links and remembers the choice",
    () =>
      Effect.gen(function* collapse() {
        const scene = yield* sidebar();

        scene
          .expect(button("Program"))
          .toHaveAttribute("aria-expanded", "true")
          .click(button("Program"))
          .expectExact(
            StoreCategory.make({ category: "program", collapsed: true })
          )
          .resolve(StoreCategory, PanelSidebarMessage.StoredChrome())
          .expect(button("Program"))
          .toHaveAttribute("aria-expanded", "false");
      })
  );

  it.effect("categories collapsed in an earlier visit start collapsed", () =>
    Effect.gen(function* restored() {
      const scene = yield* HtmlScene.make(PanelSidebar, {
        chrome: panelChrome(),
      });

      scene
        .resolve(
          ReadStoredCategories,
          PanelSidebarMessage.LoadedStoredCategories({
            collapsed: ["program", "settings"],
          })
        )
        .expect(button("Program"))
        .toHaveAttribute("aria-expanded", "false")
        .expect(button("Settings"))
        .toHaveAttribute("aria-expanded", "false")
        .expect(button("Live"))
        .toHaveAttribute("aria-expanded", "true");
    })
  );

  it.effect("folding the sidebar toggles the rail", () =>
    Effect.gen(function* fold() {
      const scene = yield* sidebar();

      scene
        .click(button("Toggle sidebar"))
        .expectExact(ToggleFold)
        .resolve(ToggleFold, PanelSidebarMessage.StoredChrome());
    })
  );

  it.effect("the current page's link is marked, the others are not", () =>
    Effect.gen(function* current() {
      const scene = yield* sidebar();

      scene
        .expect(link("Facilitators"))
        .toHaveAttribute("aria-current", "page")
        .expect(link("Proposals"))
        .toHaveAttribute("href", "/panel/event/autumn-open/proposals/");
    })
  );

  it.effect("choosing another event loads that event's dashboard", () =>
    Effect.gen(function* switchEvent() {
      const steps = yield* Story.make(PanelSidebar, { chrome: panelChrome() });

      steps
        .resolve(
          ReadStoredCategories,
          PanelSidebarMessage.LoadedStoredCategories({ collapsed: [] })
        )
        .send(PanelSidebarMessage.ChangedEvent({ slug: "winter-gathering" }))
        .expectExact(
          LoadPanelPage.make({ href: "/panel/event/winter-gathering/" })
        )
        .resolve(LoadPanelPage, PanelSidebarMessage.StoredChrome());
    })
  );

  it.effect(
    "opening slides the sidebar in and Escape slides it away again",
    () =>
      Effect.gen(function* openAndEscape() {
        const scene = yield* sidebar();
        const aside = HtmlLocator.role("complementary");
        const hidden = /-translate-x-full/u;

        scene
          .expect(aside)
          .toHaveAttribute("class", hidden)
          .fireCustomEvent(SIDEBAR_EVENT, { detail: "open" })
          .expect(aside)
          .toHaveAttribute("class", /^(?!.*-translate-x-full)/u)
          .fireDocument("keydown", { key: "Escape" })
          .expect(aside)
          .toHaveAttribute("class", hidden);
      })
  );

  it.effect("the overlay closes an open sidebar", () =>
    Effect.gen(function* overlay() {
      const scene = yield* sidebar();
      const aside = HtmlLocator.role("complementary");

      scene
        .fireCustomEvent(SIDEBAR_EVENT, { detail: "open" })
        .click(button("Close navigation"))
        .expect(aside)
        .toHaveAttribute("class", /-translate-x-full/u);
    })
  );

  it.effect("the opener button is labelled for the mobile header", () =>
    Effect.gen(function* opener() {
      const scene = yield* HtmlScene.make(PanelOpener, { locale: "en" });

      scene.expect(button("Open navigation")).toExist();
    })
  );
});
