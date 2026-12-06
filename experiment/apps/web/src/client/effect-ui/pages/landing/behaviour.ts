import {
  Duration,
  Effect,
  Filter,
  Option,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import {
  Audience,
  actCount,
  audienceForHash,
  playersHash,
} from "../../../landing/model.js";
import { writeClipboard } from "../../../shell/browser.js";

export const LandingMessage = UiSchema.TaggedEnum({
  AdvancedAct: {},
  ChangedAct: { act: Schema.Int },
  ChangedAudience: { audience: Audience },
  ChangedLocationHash: { hash: Schema.String },
  ClickedCopy: { key: Schema.String },
  Done: {},
  PressedActKey: { act: Schema.Int },
  ReadCheckedAct: { act: Schema.Int },
});

type Message = typeof LandingMessage.Type;

const ADVANCE_EVERY = Duration.seconds(6);

const CHOREOGRAPHY_DURATION = Duration.millis(1600);

const COPIED_VISIBLE_FOR = Duration.millis(1500);

const MIN_VISIBLE_FRACTION = 0.3;

const actRadio = (act: number) =>
  Option.fromNullishOr(document.querySelector<HTMLInputElement>(`#k${act}`));

const audienceRadio = (audience: Audience) =>
  Option.fromNullishOr(
    document.querySelector<HTMLInputElement>(
      audience === "players" ? "#aud-gracz" : "#aud-org"
    )
  );

export const ReadCheckedAct = Command.make("ReadCheckedAct", {}, () =>
  Effect.sync(() => {
    const checked = document.querySelector<HTMLInputElement>(
      'input[name="landing-krok"]:checked'
    );

    return LandingMessage.ReadCheckedAct({
      act: Number(checked?.id.replace("k", "") ?? 1),
    });
  })
);

export const ReadLocationHash = Command.make("ReadLocationHash", {}, () =>
  Effect.sync(() =>
    LandingMessage.ChangedLocationHash({
      hash: window.location.hash.replace(/^#/u, ""),
    })
  )
);

export const LatchChoreography = Command.make("LatchChoreography", {}, () =>
  Effect.sleep(CHOREOGRAPHY_DURATION).pipe(
    Effect.andThen(
      Effect.sync(() => {
        document.querySelector(".landing")?.classList.add("ld-done");
      })
    ),
    Effect.as(LandingMessage.Done())
  )
);

export const CheckAct = Command.make(
  "CheckAct",
  { args: { act: Schema.Int } },
  ({ act }) =>
    Effect.sync(() => {
      Option.map(actRadio(act), (radio) => {
        radio.checked = true;
      });

      return LandingMessage.Done();
    })
);

export const CheckAudience = Command.make(
  "CheckAudience",
  { args: { audience: Audience } },
  ({ audience }) =>
    Effect.sync(() => {
      Option.map(audienceRadio(audience), (radio) => {
        radio.checked = true;
      });

      return LandingMessage.Done();
    })
);

export const ReplaceAudienceHash = Command.make(
  "ReplaceAudienceHash",
  { args: { audience: Audience } },
  ({ audience }) =>
    Effect.sync(() => {
      window.history.replaceState(
        window.history.state,
        "",
        audience === "players"
          ? `#${playersHash}`
          : `${window.location.pathname}${window.location.search}`
      );

      return LandingMessage.Done();
    })
);

const copiedTargetOf = (key: string) =>
  Option.fromNullishOr(
    document.querySelector<HTMLElement>(`[data-copy-key="${CSS.escape(key)}"]`)
  );

const absoluteTextOf = (text: string) =>
  text.startsWith("/") ? `${window.location.origin}${text}` : text;

export const CopyToClipboard = Command.make(
  "CopyToClipboard",
  {
    args: { key: Schema.String },
    group: ["key"],
    mode: "switch",
  },
  ({ key }) =>
    Effect.gen(function* copyToClipboard() {
      const target = copiedTargetOf(key);

      if (Option.isNone(target)) {
        return LandingMessage.Done();
      }

      const { copyDone, copyText } = target.value.dataset;

      const popover = target.value.querySelector<HTMLElement>(
        "[data-copy-popover]"
      );

      const written = yield* writeClipboard(
        absoluteTextOf(copyText ?? "")
      ).pipe(Effect.option);

      if (Option.isNone(written) || popover === null) {
        return LandingMessage.Done();
      }

      yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          popover.dataset.show = "";
          popover.textContent = copyDone ?? "";
        }),
        () => Effect.sleep(COPIED_VISIBLE_FOR),
        () =>
          Effect.sync(() => {
            delete popover.dataset.show;
            popover.textContent = "";
          })
      );

      return LandingMessage.Done();
    })
);

const isStageVisible = () => {
  const stage = document.querySelector("#scena");

  if (stage === null) {
    return false;
  }

  const box = stage.getBoundingClientRect();

  if (box.height === 0) {
    return false;
  }

  const visible =
    Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);

  return visible >= box.height * MIN_VISIBLE_FRACTION;
};

const canAdvance = () =>
  !document.hidden &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
  isStageVisible();

const actTicks = Subscription.make(
  "landing-acts",
  Stream.fromEffectSchedule(
    Effect.sync((): Message => LandingMessage.AdvancedAct()),
    Schedule.spaced(ADVANCE_EVERY)
  ).pipe(Stream.filter(canAdvance))
);

const actOfRadio = (target: EventTarget | null) => {
  const match = /^k(?<act>[1-6])$/u.exec(
    target instanceof HTMLInputElement && target.name === "landing-krok"
      ? target.id
      : ""
  );

  return Option.fromNullishOr(match?.groups?.act).pipe(Option.map(Number));
};

const audienceOfRadio = (target: EventTarget | null) => {
  if (!(target instanceof HTMLInputElement) || target.name !== "landing-aud") {
    return Option.none<Audience>();
  }

  return Option.some<Audience>(
    target.id === "aud-gracz" ? "players" : "organizers"
  );
};

const messageOfChange = (event: Event) => {
  const act = actOfRadio(event.target);

  if (Option.isSome(act)) {
    return Option.some<Message>(LandingMessage.ChangedAct({ act: act.value }));
  }

  return audienceOfRadio(event.target).pipe(
    Option.map((audience): Message =>
      LandingMessage.ChangedAudience({ audience })
    )
  );
};

const isInsideStage = (target: EventTarget | null) =>
  target instanceof Element && target.closest("#scena") !== null;

const messageOfKey = (event: KeyboardEvent) => {
  const isPlainKey = !event.ctrlKey && !event.metaKey && !event.altKey;

  if (
    !isPlainKey ||
    !/^[1-6]$/u.test(event.key) ||
    !isInsideStage(event.target)
  ) {
    return Option.none<Message>();
  }

  event.preventDefault();

  return Option.some<Message>(
    LandingMessage.PressedActKey({ act: Number(event.key) })
  );
};

const messageOfClick = (event: MouseEvent) => {
  const target =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>("[data-copy-key]")
      : null;

  return Option.fromNullishOr(target?.dataset.copyKey).pipe(
    Option.map((key): Message => LandingMessage.ClickedCopy({ key }))
  );
};

const changes = Stream.suspend(() =>
  Stream.fromEventListener<Event>(document, "change")
).pipe(Stream.filterMap(Filter.fromPredicateOption(messageOfChange)));

const keys = Stream.suspend(() =>
  Stream.fromEventListener<KeyboardEvent>(document, "keydown")
).pipe(Stream.filterMap(Filter.fromPredicateOption(messageOfKey)));

const clicks = Stream.suspend(() =>
  Stream.fromEventListener<MouseEvent>(document, "click")
).pipe(Stream.filterMap(Filter.fromPredicateOption(messageOfClick)));

const hashes = Stream.suspend(() =>
  Stream.fromEventListener<Event>(window, "hashchange")
).pipe(
  Stream.map((): Message =>
    LandingMessage.ChangedLocationHash({
      hash: window.location.hash.replace(/^#/u, ""),
    })
  )
);

const pageEvents = Subscription.make(
  "landing-events",
  Stream.mergeAll([changes, keys, clicks, hashes], { concurrency: "unbounded" })
);

export const Landing = Html.component({
  message: LandingMessage,
  model: Schema.Struct({ act: Schema.Int, isAutoplaying: Schema.Boolean }),
  name: "Landing",
  props: Schema.Struct({}),
}).make({
  init: ($) =>
    $.set({ act: 1, isAutoplaying: true }).run(
      ReadCheckedAct.make(),
      ReadLocationHash.make(),
      LatchChoreography.make()
    ),
  subscriptions: ($) => [pageEvents, $.model.isAutoplaying && actTicks],
  update: {
    AdvancedAct: ($) => {
      if (!$.model.isAutoplaying) {
        return $.model;
      }

      const act = ($.model.act % actCount) + 1;

      return $.evolve({ act }).run(CheckAct.make({ act }));
    },
    ChangedAct: ($, { act }) => $.evolve({ act, isAutoplaying: false }),
    ChangedAudience: ($, { audience }) =>
      $.run(ReplaceAudienceHash.make({ audience })),
    ChangedLocationHash: ($, { hash }) =>
      hash === "" || audienceForHash(hash) === "players"
        ? $.run(CheckAudience.make({ audience: audienceForHash(hash) }))
        : $.model,
    ClickedCopy: ($, { key }) => $.run(CopyToClipboard.make({ key })),
    Done: ($) => $.model,
    PressedActKey: ($, { act }) =>
      $.evolve({ act, isAutoplaying: false }).run(CheckAct.make({ act })),
    ReadCheckedAct: ($, { act }) => $.evolve({ act }),
  },
  view: (h) => h.text(""),
});
