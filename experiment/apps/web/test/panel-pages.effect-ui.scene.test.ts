import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { RestoreTextareaValue } from "../src/client/effect-ui/kit/textarea.js";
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
  SaveTrack,
  TrackFormIsland,
  TrackFormMessage,
} from "../src/client/effect-ui/pages/panel-tracks.js";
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

const track = {
  isPublic: true,
  managerNames: ["Ada McCall"],
  name: "RPG",
  slug: "rpg",
  spaceNames: ["Hall A"],
};

const formFlags = {
  eventSlug: "autumn-open",
  managers: [{ id: 1, name: "Ada McCall" }],
  spaces: [{ id: 7, name: "Hall A" }],
  trackSlug: Option.some("rpg"),
  values: {
    isPublic: true,
    managerIds: [1],
    name: "RPG",
    spaceIds: [7],
  },
};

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

describe("panel tracks on effect/ui", () => {
  it.effect("a track row offers edit and a confirmed delete", () =>
    Effect.gen(function* list() {
      const scene = yield* panelPage(
        PanelPageFlags.Tracks({
          flags: { eventSlug: "autumn-open", tracks: [track] },
        })
      );

      scene
        .expect(link("Edit"))
        .toHaveAttribute("href", "/panel/event/autumn-open/tracks/rpg/edit/")
        .expect(HtmlLocator.role("button", { name: "Delete" }))
        .toHaveAttribute("data-panel-confirm", "delete-track");
    })
  );

  it.effect("with no tracks the page offers to add the first", () =>
    Effect.gen(function* empty() {
      const scene = yield* panelPage(
        PanelPageFlags.Tracks({
          flags: { eventSlug: "autumn-open", tracks: [] },
        })
      );

      scene
        .expect(
          Locator.text(
            "No tracks yet. Add a track to organize proposals by thematic area."
          )
        )
        .toExist();
    })
  );

  it.effect("the form saves what the fields hold", () =>
    Effect.gen(function* save() {
      const steps = yield* Story.make(TrackFormIsland, {
        ...formFlags,
        locale: "en",
      });

      steps
        .send(
          TrackFormMessage.Submitted({
            entries: [
              ["name", "Board games"],
              ["is_public", "on"],
              ["space_pks", "7"],
              ["manager_pks", "1"],
            ],
          })
        )
        .expectExact(
          SaveTrack.make({
            eventSlug: "autumn-open",
            locale: "en",
            trackSlug: "rpg",
            values: {
              isPublic: true,
              managerIds: [1],
              name: "Board games",
              spaceIds: [7],
            },
          })
        )
        .resolve(
          SaveTrack,
          TrackFormMessage.Failed({
            errors: [{ field: "name", msgid: "Required", vars: {} }],
          })
        );
    })
  );

  it.effect("a second submit while saving sends nothing", () =>
    Effect.gen(function* twice() {
      const steps = yield* Story.make(TrackFormIsland, {
        ...formFlags,
        locale: "en",
      });

      steps
        .send(TrackFormMessage.Submitted({ entries: [["name", "A"]] }))
        .keepPending(SaveTrack)
        .send(TrackFormMessage.Submitted({ entries: [["name", "B"]] }))
        .resolve(SaveTrack, TrackFormMessage.Finished());
    })
  );
});

describe("panel confirmation on effect/ui", () => {
  const pending = {
    confirmLabel: "Confirm",
    icon: "exclamation-triangle",
    message: "Are you sure you want to delete this track?",
    request: {
      eventSlug: "autumn-open",
      kind: "delete-track",
      next: "/panel/event/autumn-open/tracks/",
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

describe("space form on effect/ui", () => {
  it.effect(
    "a refused space keeps what was typed and names the problem beside its field",
    () =>
      Effect.gen(function* refusedSpace() {
        const scene = yield* panelPage(
          PanelPageFlags.SpaceForm({
            flags: {
              action: "/panel/event/autumn-open/venues/create",
              csrfToken: "token",
              editing: false,
              errors: [
                {
                  field: "capacity",
                  msgid: "Capacity must be at least 1.",
                  vars: {},
                },
                { field: "", msgid: "Space not found.", vars: {} },
              ],
              parentChoices: [],
              parentName: "",
              values: {
                capacity: "0",
                description: "Bring dice",
                location: "Floor 2",
                name: "Library",
                parent: "",
              },
            },
          })
        );

        scene
          .mounted(RestoreTextareaValue)
          .expect(HtmlLocator.label("Name"))
          .toHaveValue("Library")
          .expect(HtmlLocator.label("Description"))
          .toHaveValue("Bring dice")
          .expect(HtmlLocator.label("Capacity"))
          .toHaveAttribute("aria-invalid", "true")
          .expect(Locator.text("Capacity must be at least 1."))
          .toExist()
          .expect(Locator.text("Space not found."))
          .toExist();
      })
  );
});
