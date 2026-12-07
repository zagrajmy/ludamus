import { describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { RestoreTextareaValue } from "../src/client/effect-ui/kit/textarea.js";
import {
  FacilitatorFormIsland,
  FacilitatorFormMessage,
  SaveFacilitator,
} from "../src/client/effect-ui/pages/panel-facilitator-pages.js";
import {
  ProposalFormIsland,
  ProposalFormMessage,
  ReadCover,
  SaveProposal,
} from "../src/client/effect-ui/pages/panel-proposal-form.js";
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

const detail = {
  accreditationType: "guest",
  displayName: "Ada McCall",
  eventSlug: "autumn-open",
  internalComment: "",
  isCollective: false,
  isDeleted: false,
  linkedUser: "",
  organizerName: "",
  sessions: [],
  slug: "ada-mccall",
} as const;

const facilitatorForm = {
  eventSlug: "autumn-open",
  facilitatorSlug: Option.none<string>(),
  organizerName: "",
  savedName: "",
  values: {
    accreditationType: "none",
    assignMe: false,
    displayName: "",
    internalComment: "",
    isCollective: false,
  },
} as const;

const proposalValues = {
  categoryId: "3",
  contactEmail: "",
  description: "",
  duration: "",
  durationHours: "",
  durationMinutes: "",
  facilitatorIds: [1],
  facilitatorName: "Ada",
  minAge: "",
  participantsLimit: "",
  timeSlotIds: [9],
  title: "Dungeon",
  trackIds: [],
};

const proposalForm = {
  cancelUrl: "/panel/event/autumn-open/proposals/",
  categories: [{ durations: ["PT1H"], id: 3, name: "RPG" }],
  coverName: "",
  coverUrl: "",
  eventSlug: "autumn-open",
  facilitators: [
    { id: 1, name: "Ada McCall" },
    { id: 2, name: "Bo Lin" },
  ],
  next: "",
  proposalId: Option.some(12),
  savedTitle: "Dungeon",
  tracks: [],
  values: proposalValues,
};

describe("facilitator bin and detail on effect/ui", () => {
  it.effect("each binned facilitator offers a restore back to the list", () =>
    Effect.gen(function* bin() {
      const scene = yield* panelPage(
        PanelPageFlags.FacilitatorBin({
          flags: {
            eventSlug: "autumn-open",
            listPath: "/panel/event/autumn-open/facilitators/",
            rows: [
              {
                deletedLabel: "today",
                displayName: "Ada McCall",
                slug: "ada-mccall",
              },
            ],
          },
        })
      );

      scene
        .expect(HtmlLocator.role("button", { name: "Restore" }))
        .toHaveAttribute("data-panel-run", "restore-facilitator")
        .expect(HtmlLocator.role("button", { name: "Restore" }))
        .toHaveAttribute("data-target", "ada-mccall");
    })
  );

  it.effect("a deleted facilitator says so and offers the way back", () =>
    Effect.gen(function* deleted() {
      const scene = yield* panelPage(
        PanelPageFlags.FacilitatorDetail({
          flags: { ...detail, isDeleted: true },
        })
      );

      scene
        .expect(
          Locator.text(
            "This facilitator is deleted — they show up nowhere in the program."
          )
        )
        .toExist()
        .expect(HtmlLocator.role("link", { name: "Edit" }))
        .toBeAbsent();
    })
  );
});

describe("facilitator form on effect/ui", () => {
  it.effect("a new facilitator saves what the fields hold", () =>
    Effect.gen(function* save() {
      const steps = yield* Story.make(FacilitatorFormIsland, {
        ...facilitatorForm,
        locale: "en",
      });

      steps
        .send(
          FacilitatorFormMessage.Submitted({
            entries: [
              ["display_name", "Bo Lin"],
              ["accreditation_type", "guest"],
              ["assign_me", "on"],
            ],
          })
        )
        .expectExact(
          SaveFacilitator.make({
            eventSlug: "autumn-open",
            facilitatorSlug: null,
            locale: "en",
            values: {
              accreditationType: "guest",
              assignMe: true,
              displayName: "Bo Lin",
              internalComment: "",
              isCollective: false,
            },
          })
        )
        .resolve(
          SaveFacilitator,
          FacilitatorFormMessage.Failed({
            errors: [{ field: "display_name", msgid: "Required", vars: {} }],
          })
        );
    })
  );
});

describe("proposal form on effect/ui", () => {
  it.effect("an edit saves the fields and keeps the chosen time slots", () =>
    Effect.gen(function* save() {
      const steps = yield* Story.make(ProposalFormIsland, {
        ...proposalForm,
        locale: "en",
      });

      steps
        .send(
          ProposalFormMessage.Submitted({
            entries: [
              ["title", "Dungeon II"],
              ["category_id", "3"],
              ["facilitator_name", "Ada"],
              ["facilitator_ids", "1"],
              ["facilitator_ids", "2"],
              ["duration", "PT1H"],
            ],
          })
        )
        .expectExact(
          SaveProposal.make({
            coverImage: null,
            coverImageClear: false,
            eventSlug: "autumn-open",
            locale: "en",
            next: "",
            proposalId: 12,
            values: {
              ...proposalValues,
              duration: "PT1H",
              facilitatorIds: [1, 2],
              title: "Dungeon II",
            },
          })
        )
        .resolve(SaveProposal, ProposalFormMessage.Finished());
    })
  );

  it.effect("a picked cover is read and sent along with the save", () =>
    Effect.gen(function* cover() {
      const steps = yield* Story.make(ProposalFormIsland, {
        ...proposalForm,
        locale: "en",
      });

      steps
        .send(ProposalFormMessage.PickedCover())
        .expectExact(ReadCover.make())
        .resolve(
          ReadCover,
          ProposalFormMessage.ChosenCover({
            dataUrl: "data:image/png;base64,AAAA",
            name: "cover.png",
            previewUrl: "blob:cover",
          })
        )
        .send(ProposalFormMessage.Submitted({ entries: [["title", "T"]] }))
        .expectExact(
          SaveProposal.make({
            coverImage: {
              dataUrl: "data:image/png;base64,AAAA",
              name: "cover.png",
            },
            coverImageClear: false,
            eventSlug: "autumn-open",
            locale: "en",
            next: "",
            proposalId: 12,
            values: {
              ...proposalValues,
              categoryId: "",
              facilitatorIds: [],
              facilitatorName: "",
              title: "T",
            },
          })
        )
        .resolve(SaveProposal, ProposalFormMessage.Finished());
    })
  );

  it.effect("searching hides facilitators that do not match", () =>
    Effect.gen(function* search() {
      const scene = yield* HtmlScene.make(ProposalFormIsland, {
        ...proposalForm,
        locale: "en",
      });

      scene
        .mounted(RestoreTextareaValue)
        .type(HtmlLocator.label("Search facilitators by name"), "zzz")
        .expect(Locator.text("No facilitators match your search."))
        .toExist();
    })
  );
});
