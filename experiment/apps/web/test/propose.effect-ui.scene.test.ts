import { describe, expect, it } from "@effect/vitest";
import { PersonalAccepted } from "@zagrajmy/core/contracts";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import {
  WriteRawHtml,
  spliceRawHtml,
} from "../src/client/effect-ui/kit/raw-html.js";
import { RestoreTextareaValue } from "../src/client/effect-ui/kit/textarea.js";
import { ProposeWizard } from "../src/client/effect-ui/pages/propose.js";
import {
  EnhanceWriteIn,
  LoadWithFlash,
  PostStep,
  ReadFormSnapshot,
  SubmitProposal,
} from "../src/client/effect-ui/propose/commands.js";
import {
  CopyIntent,
  ProposeMessage,
  UndoIntent,
} from "../src/client/effect-ui/propose/message.js";
import { proposeFlags } from "./propose-fixtures.js";

const personalAccepted = ProposeMessage.AcceptedStep({
  accepted: PersonalAccepted.make({
    formValues: { contact_email: "anon@example.com" },
    personal: { answers: {}, contactEmail: "anon@example.com" },
  }),
  data: { contact_email: ["anon@example.com"] },
  descriptionHtml: "",
  step: "personal",
});

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });

const email = HtmlLocator.role("textbox", { name: /Contact Email/u });

const customValue = HtmlLocator.role("textbox", {
  name: "Custom value for: Any trigger warnings?",
});

const onDetails = () =>
  HtmlScene.make(ProposeWizard, proposeFlags()).pipe(
    Effect.map((scene) =>
      scene
        .submit(email)
        .resolve(PostStep, personalAccepted)
        .mounted(WriteRawHtml)
        .mounted(RestoreTextareaValue)
    )
  );

describe("proposal wizard on effect/ui", () => {
  it.effect(
    "an anonymous visitor starts on their information with a required contact email and a login nudge",
    () =>
      Effect.gen(function* opening() {
        const scene = yield* HtmlScene.make(ProposeWizard, proposeFlags());

        scene
          .expect(HtmlLocator.role("navigation", { name: "Proposal progress" }))
          .toExist()
          .expect(Locator.text("Your info"))
          .toExist()
          .expect(Locator.text("Category"))
          .toBeAbsent()
          .expect(HtmlLocator.role("heading", { name: "Your Information" }))
          .toExist()
          .expect(email)
          .toHaveAttribute("required", "")
          .expect(HtmlLocator.role("link", { name: "Log in" }))
          .toHaveAttribute(
            "href",
            "/crowd/login-required/?next=/event/open-mic/session/propose/"
          )
          .expect(button(/Back/u))
          .toBeAbsent();
      })
  );

  it.effect(
    "the session step names a multi-select by its legend and labels the write-in after its question",
    () =>
      Effect.gen(function* sessionStep() {
        const scene = yield* onDetails();

        scene
          .expect(Locator.text("semicolon separated"))
          .toExist()
          .mounted(EnhanceWriteIn, true)
          .expect(Locator.text("Type a value and press Enter to add it."))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Session Details" }))
          .toExist()
          .expect(HtmlLocator.role("group", { name: /^Trigger warnings/u }))
          .toExist()
          .expect(customValue)
          .toHaveAttribute("maxlength", "50")
          .expect(HtmlLocator.role("combobox", { name: /Duration/u }))
          .toBeAbsent()
          .expect(Locator.text("1h"))
          .toExist()
          .expect(
            HtmlLocator.role("heading", { name: "Visible to organizers only" })
          )
          .toExist()
          .expect(button(/Back/u))
          .toExist();
      })
  );

  it.effect(
    "a server rejection puts Django's message beside the write-in it belongs to",
    () =>
      Effect.gen(function* rejection() {
        const scene = yield* onDetails();

        scene
          .mounted(EnhanceWriteIn, false)
          .submit(HtmlLocator.label("Title"))
          .resolve(
            PostStep,
            ProposeMessage.RejectedStep({
              errors: {
                session_triggers_custom: [
                  {
                    code: "max_length",
                    msgid:
                      "Ensure this value has at most %(limit_value)d character (it has %(show_value)d).",
                    plural: {
                      count: 50,
                      msgid:
                        "Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).",
                    },
                    vars: { limit_value: 50, show_value: 51 },
                  },
                ],
              },
            })
          )
          .expect(customValue)
          .toHaveAttribute("aria-invalid", "true")
          .expect(customValue)
          .toHaveAttribute(
            "aria-describedby",
            "id_session_triggers_custom_error"
          )
          .expect(
            Locator.text(
              "Ensure this value has at most 50 characters (it has 51)."
            )
          )
          .toExist();
      })
  );
});

describe("proposal wizard steps on effect/ui", () => {
  const flags = proposeFlags();

  it("opens on their details when a single category is picked for the proposer", () => {
    expect(flags.categories).toHaveLength(1);
  });

  it.effect(
    "Continue posts the step and moves on only once the server accepts it",
    () =>
      Effect.gen(function* continuing() {
        const steps = yield* Story.make(ProposeWizard, flags);

        steps
          .send(
            ProposeMessage.SubmittedStep({
              entries: [["contact_email", "anon@example.com"]],
              step: "personal",
            })
          )
          .check((current) => {
            expect(current.model.step).toBe("personal");
            expect(current.model.isBusy).toBe(true);
          })
          .expectExact(
            PostStep.make({
              categoryId: 8,
              data: { contact_email: ["anon@example.com"] },
              eventSlug: "open-mic",
              step: "personal",
            })
          )
          .resolve(PostStep, personalAccepted)
          .check((current) => {
            expect(current.model.step).toBe("details");
            expect(current.model.acceptedPersonal?.contactEmail).toBe(
              "anon@example.com"
            );
          });
      })
  );

  it.effect("a rejected step stays put and carries the field errors", () =>
    Effect.gen(function* rejected() {
      const steps = yield* Story.make(ProposeWizard, flags);

      steps
        .send(
          ProposeMessage.SubmittedStep({
            entries: [["contact_email", "nope"]],
            step: "personal",
          })
        )
        .resolve(
          PostStep,
          ProposeMessage.RejectedStep({
            errors: {
              contact_email: [
                {
                  code: "invalid",
                  msgid: "Enter a valid email address.",
                  plural: null,
                  vars: {},
                },
              ],
            },
          })
        )
        .check((current) => {
          expect(current.model.step).toBe("personal");
          expect(current.model.isBusy).toBe(false);
          expect(Object.keys(current.model.errors)).toStrictEqual([
            "contact_email",
          ]);
        });
    })
  );

  it.effect(
    "Back from the session step returns to the personal step with what was accepted there",
    () =>
      Effect.gen(function* back() {
        const steps = yield* Story.make(ProposeWizard, flags);

        steps
          .send(personalAccepted)
          .send(ProposeMessage.ClickedBack({ from: "details" }))
          .check((current) => {
            expect(current.model.step).toBe("personal");
            expect(current.model.personalDraft.contact_email).toStrictEqual([
              "anon@example.com",
            ]);
          });
      })
  );

  it.effect(
    "copying an earlier session keeps what it does not copy, and Undo restores only what it replaced",
    () =>
      Effect.gen(function* copying() {
        const steps = yield* Story.make(ProposeWizard, flags);

        steps
          .send(personalAccepted)
          .send(ProposeMessage.ClickedCopyFrom({ sessionId: 5 }))
          .resolve(
            ReadFormSnapshot,
            ProposeMessage.ReadForm({
              data: { facilitator_name: ["Ola"], title: ["Typed"] },
              intent: CopyIntent.make({ sessionId: 5 }),
            })
          )
          .check((current) => {
            const { detailsDraft } = current.model;

            expect(detailsDraft.title).toStrictEqual(["Play Mothership"]);
            expect(detailsDraft.facilitator_name).toStrictEqual(["Ola"]);
            expect(detailsDraft.session_triggers_custom).toStrictEqual([
              "krew",
            ]);
            expect(current.model.copiedSnapshot).not.toBeNull();
          })
          .send(ProposeMessage.ClickedUndoCopy())
          .resolve(
            ReadFormSnapshot,
            ProposeMessage.ReadForm({
              data: {
                facilitator_name: ["Ola Wrzos"],
                title: ["Play Mothership"],
              },
              intent: UndoIntent.make({}),
            })
          )
          .check((current) => {
            const { detailsDraft } = current.model;

            expect(detailsDraft.title).toStrictEqual(["Typed"]);
            expect(detailsDraft.facilitator_name).toStrictEqual(["Ola Wrzos"]);
            expect(detailsDraft.session_triggers_custom).toStrictEqual([]);
            expect(current.model.copiedSnapshot).toBeNull();
          });
      })
  );

  it.effect(
    "a rate-limited submit goes back to the wizard with Django's warning",
    () =>
      Effect.gen(function* throttled() {
        const steps = yield* Story.make(ProposeWizard, flags);

        steps
          .send(ProposeMessage.ClickedSubmitProposal())
          .expectHas(
            SubmitProposal.make({
              availability: [],
              categoryId: 8,
              details: {},
              eventSlug: "open-mic",
              personal: null,
              successText: "Session proposal '{}' submitted successfully!",
            })
          )
          .resolve(
            SubmitProposal,
            ProposeMessage.FailedSubmitProposal({
              errors: {},
              reason: "Throttled",
              step: null,
            })
          )
          .expectExact(
            LoadWithFlash.make({
              href: "/event/open-mic/session/propose/",
              level: "error",
              text: "Please wait before submitting another proposal.",
            })
          )
          .resolve(LoadWithFlash, ProposeMessage.CompletedNavigation())
          .check((current) => {
            expect(current.model.isBusy).toBe(false);
          });
      })
  );
});

describe("proposal wizard rich text", () => {
  it("fills an empty block by its key and leaves other blocks alone", () => {
    const html =
      '<div id="a" data-raw-html="help-one" class="x"></div><div data-raw-html="help-two"></div><div data-raw-html="help-three">kept</div>';

    expect(
      spliceRawHtml(
        html,
        new Map([
          ["help-one", "<p>One</p>"],
          ["help-three", "<p>Three</p>"],
        ])
      )
    ).toBe(
      '<div id="a" data-raw-html="help-one" class="x"><p>One</p></div><div data-raw-html="help-two"></div><div data-raw-html="help-three">kept</div>'
    );
  });

  it.effect(
    "opens on the category step when the proposer has to choose one",
    () =>
      Effect.gen(function* categories() {
        const flags = proposeFlags({
          categories: proposeFlags().categories.flatMap((category) => [
            category,
            { ...category, id: 9, name: "Workshop" },
          ]),
          uncategorizedSteps: ["category", "personal", "details", "review"],
        });

        const steps = yield* Story.make(ProposeWizard, flags);

        steps.check((current) => {
          expect(current.model.categoryId).toBeNull();
          expect(current.model.step).toBe("category");
        });
      })
  );
});
