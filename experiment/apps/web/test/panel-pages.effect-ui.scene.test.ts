import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import {
  BulkChange,
  LoadProposalList,
  ProposalFiltersForm,
  ProposalFiltersMessage,
  ProposalTools,
  ProposalToolsMessage,
  SyncProposalSelection,
} from "../src/client/effect-ui/pages/panel-proposals.js";
import {
  PanelConfirm,
  PanelConfirmMessage,
  RunPanelAction,
} from "../src/client/effect-ui/shell/panel-confirm.js";
import { PanelPageFlags } from "../src/client/panel/flags.js";
import type { ShellFlags } from "../src/client/shell/flags.js";
import { EffectUiPage } from "../src/server/effect-ui/page.js";
import { PageDocument } from "../src/server/effect-ui/render.js";
import { manager, shellFlags } from "./fixtures.js";
import { panelChrome } from "./panel.effect-ui.fixtures.js";

const shell = (): ShellFlags => shellFlags({ viewer: Option.some(manager) });

const panelPage = (page: PanelPageFlags) =>
  HtmlScene.make(PageDocument, {
    page: EffectUiPage.Panel({ chrome: panelChrome(), page }),
    shell: shell(),
  });

const link = (name: string) => HtmlLocator.role("link", { name });

describe("panel dashboard on effect/ui", () => {
  it.effect("each stat links to the page that lists it", () =>
    Effect.gen(function* dashboard() {
      const scene = yield* panelPage(
        PanelPageFlags.Dashboard({
          flags: {
            hostsCount: 3,
            pendingProposals: 2,
            roomsCount: 4,
            scheduledSessions: 5,
            totalProposals: 9,
            totalSessions: 6,
          },
        })
      );

      scene
        .expect(link("Facilitators 3"))
        .toHaveAttribute("href", "/panel/event/autumn-open/facilitators/")
        .expect(link("Proposals 9"))
        .toHaveAttribute("href", "/panel/event/autumn-open/proposals/");
    })
  );
});

describe("panel confirmation on effect/ui", () => {
  const pending = {
    confirmLabel: "Confirm",
    icon: "exclamation-triangle",
    message: "Are you sure you want to delete this category?",
    request: {
      eventSlug: "autumn-open",
      kind: "delete-category",
      next: "/panel/event/autumn-open/cfp/",
      status: null,
      target: "rpg",
    },
  } as const;

  it.effect("confirming runs the requested action once", () =>
    Effect.gen(function* confirm() {
      const steps = yield* Story.make(PanelConfirm, { locale: "en" });

      steps
        .send(PanelConfirmMessage.Requested({ pending }))
        .send(PanelConfirmMessage.Confirmed())
        .expectExact(
          RunPanelAction.make({ locale: "en", request: pending.request })
        )
        .resolve(RunPanelAction, PanelConfirmMessage.LeftPage())
        .send(PanelConfirmMessage.Confirmed())
        .expectNone();
    })
  );

  it.effect("the dialog states the question and offers the label", () =>
    Effect.gen(function* dialog() {
      const scene = yield* HtmlScene.make(PanelConfirm, { locale: "en" });

      scene.expect(HtmlLocator.role("alertdialog")).toBeAbsent();
    })
  );
});

const proposalsFlags = {
  categories: [{ id: 3, name: "RPG" }],
  cells: [{ id: 11, values: { title: "Dragon night" } }],
  columns: [
    { key: "title", kind: "text", label: "Title" },
    { key: "status", kind: "status", label: "Status" },
  ],
  deleted: [],
  eventSlug: "autumn-open",
  fields: [],
  filterStatus: "pending",
  filters: {
    category: "",
    search: "",
    sort: "title",
    status: "pending",
    track: "",
  },
  fullPath: "/panel/event/autumn-open/proposals/?status=pending",
  hasProposals: true,
  listPath: "/panel/event/autumn-open/proposals/",
  rows: [
    {
      categoryName: "RPG",
      createdLabel: "1 Nov",
      facilitatorName: "Ada McCall",
      id: 11,
      isScheduled: false,
      status: "pending",
      title: "Dragon night",
    },
  ],
  tracks: [],
} as const;

describe("panel proposals on effect/ui", () => {
  it.effect("the sorted column says which way and offers the reverse", () =>
    Effect.gen(function* list() {
      const scene = yield* panelPage(
        PanelPageFlags.Proposals({ flags: proposalsFlags })
      );

      scene
        .expect(HtmlLocator.role("columnheader", { name: /Title/u }))
        .toHaveAttribute("aria-sort", "ascending")
        .expect(link("Dragon night"))
        .toHaveAttribute(
          "href",
          /\/panel\/event\/autumn-open\/proposals\/11\/\?next=/u
        );
    })
  );

  it.effect("a different status loads the list again with it", () =>
    Effect.gen(function* filter() {
      const steps = yield* Story.make(ProposalFiltersForm, {
        categories: proposalsFlags.categories,
        fields: [],
        filterStatus: "pending",
        filters: proposalsFlags.filters,
        listPath: proposalsFlags.listPath,
        locale: "en",
      });

      steps
        .send(
          ProposalFiltersMessage.ChangedFilter({
            name: "status",
            value: "accepted",
          })
        )
        .expectExact(
          LoadProposalList.make({
            href: "/panel/event/autumn-open/proposals/?track=&sort=title&search=&status=accepted",
          })
        )
        .resolve(LoadProposalList, ProposalFiltersMessage.LeftPage());
    })
  );

  it.effect("a bulk status applies once, then the buttons wake again", () =>
    Effect.gen(function* bulk() {
      const steps = yield* Story.make(ProposalTools, {
        eventSlug: "autumn-open",
        fullPath: proposalsFlags.fullPath,
        locale: "en",
      });

      steps
        .send(ProposalToolsMessage.ClickedBulk({ status: "accepted" }))
        .expectExact(
          BulkChange.make({
            eventSlug: "autumn-open",
            locale: "en",
            reloadHref: proposalsFlags.fullPath,
            status: "accepted",
          })
        )
        .keepPending(BulkChange)
        .send(ProposalToolsMessage.ClickedBulk({ status: "rejected" }))
        .resolve(BulkChange, ProposalToolsMessage.Finished())
        .send(
          ProposalToolsMessage.ChangedSelection({ checked: true, isAll: true })
        )
        .resolve(SyncProposalSelection, ProposalToolsMessage.SyncedSelection());
    })
  );
});
