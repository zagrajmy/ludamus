import { CurrentSphere, EventStore, PanelStore } from "@zagrajmy/core";
import type { Event } from "@zagrajmy/core";
import type { PanelMode } from "@zagrajmy/core/panel/access";
import { currentPanelAccess, refusalFor } from "@zagrajmy/core/panel/access";
import { loadPanelEventChrome } from "@zagrajmy/core/panel/context";
import { Array, DateTime, Effect, Option } from "effect";

import type { PanelNav } from "../../../client/panel/chrome.js";
import { PanelPageFlags } from "../../../client/panel/flags.js";
import type { PanelPageFlags as PageFlagsType } from "../../../client/panel/flags.js";
import type { SpaceFormFlags } from "../../../client/panel/venues/flags.js";
import { EffectUiPage } from "../../effect-ui/page.js";
import type { RenderedPage } from "../../effect-ui/page.js";
import type { RequestContext } from "../../request-context.js";
import { Routed } from "../../routed.js";
import { loadCategoryCreate, loadCategoryEdit, loadCfp } from "./cfp.js";
import { eventChrome, providePanelServices } from "./context.js";
import {
  loadFacilitatorBin,
  loadFacilitatorForm,
  loadFacilitatorPage,
  loadFacilitators,
} from "./facilitators.js";
import {
  TrackOutsideEvent,
  loadProposalDetail,
  loadProposalForm,
  loadProposals,
} from "./proposals.js";
import {
  loadEventSettings,
  loadProposalSettings,
  loadSphereSettingsPage,
} from "./settings.js";
import { loadTimetable } from "./timetable.js";
import { loadTrackForm, loadTracks } from "./tracks.js";
import {
  SpaceCopyPage,
  loadSpaceCopy,
  loadSpaceCreate,
  loadSpaceEdit,
  loadVenues,
} from "./venues.js";

const SPHERE_SETTINGS_PATH = "/multiverse/panel/";

export const isPanelPath = (pathname: string) =>
  pathname.startsWith("/panel/") || pathname === SPHERE_SETTINGS_PATH;

const LOGIN_URL = "/crowd/login-required/";

const page = (rendered: RenderedPage, status = 200) =>
  Routed.Page({ page: rendered, status });

const redirect = (location: string, error?: string) =>
  error === undefined
    ? Routed.Redirect({ location, status: 302 })
    : Routed.Redirect({
        flashes: [{ level: "error", text: error }],
        location,
        status: 302,
      });

const notFound = (context: RequestContext) =>
  page(EffectUiPage.NotFound({ flags: { path: context.url.pathname } }), 404);

const notPorted = (context: RequestContext) =>
  page(
    EffectUiPage.NotPorted({
      flags: {
        pageName: context.translator.t("Panel"),
        path: context.url.pathname,
      },
    }),
    501
  );

const gate = Effect.fn("PanelRouter.gate")(function* gate(
  context: RequestContext,
  mode: PanelMode
) {
  const access = yield* currentPanelAccess();

  return refusalFor(access, mode).pipe(
    Option.map((refusal) =>
      refusal.reason === "sign_in"
        ? redirect(
            `${LOGIN_URL}?next=${encodeURIComponent(context.url.pathname + context.url.search).replaceAll("%2F", "/")}`
          )
        : redirect(
            "/",
            context.translator.t(
              "You don't have permission to access the backoffice panel."
            )
          )
    )
  );
});

type PanelChrome = Effect.Success<ReturnType<typeof loadPanelEventChrome>>;

const panelPage = (
  context: RequestContext,
  options: Readonly<{
    activeNav: PanelNav;
    chrome: PanelChrome;
    page: PageFlagsType;
  }>
) =>
  page(
    EffectUiPage.Panel({
      chrome: eventChrome(context, {
        ...options.chrome,
        activeNav: options.activeNav,
      }),
      page: options.page,
    })
  );

const cfpSubpages = new Set(["personal-data", "session-fields", "time-slots"]);

const eventMissing = (context: RequestContext) =>
  redirect("/panel/", context.translator.t("Event not found."));

const routeProposals = Effect.fn("PanelRouter.routeProposals")(
  function* routeProposals(
    context: RequestContext,
    chrome: PanelChrome,
    rest: readonly string[]
  ) {
    const at = (pageFlags: PageFlagsType) =>
      panelPage(context, { activeNav: "proposals", chrome, page: pageFlags });

    const listHref = `/panel/event/${chrome.event.slug}/proposals/`;

    const missing = () =>
      redirect(listHref, context.translator.t("Proposal not found."));

    const [first, second] = rest;

    if (first === undefined) {
      const list = yield* loadProposals(context, chrome).pipe(
        Effect.asSome,
        Effect.catchIf(
          (error): error is TrackOutsideEvent =>
            error instanceof TrackOutsideEvent,
          () => Effect.succeedNone
        )
      );

      return Option.match(list, {
        onNone: () => notFound(context),
        onSome: (flags) => at(PanelPageFlags.Proposals({ flags })),
      });
    }

    if (first === "create" && second === undefined) {
      const form = yield* loadProposalForm(
        context,
        chrome.event,
        Option.none()
      );

      return Option.match(form, {
        onNone: missing,
        onSome: (flags) => at(PanelPageFlags.ProposalForm({ flags })),
      });
    }

    if (/^\d+$/u.test(first)) {
      const id = Number(first);

      if (second === undefined) {
        const detail = yield* loadProposalDetail(context, chrome.event, id);

        return Option.match(detail, {
          onNone: missing,
          onSome: (flags) => at(PanelPageFlags.ProposalDetail({ flags })),
        });
      }

      if (second === "edit" && rest.length === 2) {
        const form = yield* loadProposalForm(
          context,
          chrome.event,
          Option.some(id)
        );

        return Option.match(form, {
          onNone: missing,
          onSome: (flags) => at(PanelPageFlags.ProposalForm({ flags })),
        });
      }
    }

    return notPorted(context);
  }
);

const routeFacilitators = Effect.fn("PanelRouter.routeFacilitators")(
  function* routeFacilitators(
    context: RequestContext,
    chrome: PanelChrome,
    rest: readonly string[]
  ) {
    const at = (pageFlags: PageFlagsType) =>
      panelPage(context, {
        activeNav: "facilitators",
        chrome,
        page: pageFlags,
      });

    const listHref = `/panel/event/${chrome.event.slug}/facilitators/`;

    const missing = () =>
      redirect(listHref, context.translator.t("Facilitator not found."));

    const [first, second] = rest;

    if (first === undefined) {
      return at(
        PanelPageFlags.Facilitators({
          flags: yield* loadFacilitators(context, chrome),
        })
      );
    }

    if (first === "bin" && second === undefined) {
      return at(
        PanelPageFlags.FacilitatorBin({
          flags: yield* loadFacilitatorBin(context, chrome.event),
        })
      );
    }

    if (first === "create" && second === undefined) {
      const form = yield* loadFacilitatorForm(chrome.event, Option.none());

      return Option.match(form, {
        onNone: missing,
        onSome: (flags) => at(PanelPageFlags.FacilitatorForm({ flags })),
      });
    }

    if (["merge", "columns", "export"].includes(first)) {
      return notPorted(context);
    }

    if (second === undefined) {
      const detail = yield* loadFacilitatorPage(chrome.event, first);

      return Option.match(detail, {
        onNone: missing,
        onSome: (flags) => at(PanelPageFlags.FacilitatorDetail({ flags })),
      });
    }

    if (second === "edit" && rest.length === 2) {
      const form = yield* loadFacilitatorForm(chrome.event, Option.some(first));

      return Option.match(form, {
        onNone: missing,
        onSome: (flags) => at(PanelPageFlags.FacilitatorForm({ flags })),
      });
    }

    return notPorted(context);
  }
);

const routeVenues = Effect.fn("PanelRouter.routeVenues")(function* routeVenues(
  context: RequestContext,
  chrome: PanelChrome,
  rest: readonly string[]
) {
  const { event } = chrome;
  const sphere = yield* CurrentSphere;
  const section = rest.join("/");
  const list = `/panel/event/${event.slug}/venues/`;

  const missing = () =>
    redirect(list, context.translator.t("Space not found."));

  const at = (pageFlags: PageFlagsType) =>
    panelPage(context, { activeNav: "venues", chrome, page: pageFlags });

  const form = (flags: Option.Option<SpaceFormFlags>) =>
    Option.match(flags, {
      onNone: missing,
      onSome: (found) => at(PanelPageFlags.SpaceForm({ flags: found })),
    });

  if (section === "") {
    return at(
      PanelPageFlags.Venues({ flags: yield* loadVenues(event, sphere.id) })
    );
  }

  if (section === "create") {
    return form(yield* loadSpaceCreate(event, Option.none()));
  }

  const [spaceKey = "", ...action] = rest;
  const verb = action.join("/");

  if (verb === "create") {
    return form(yield* loadSpaceCreate(event, Option.some(spaceKey)));
  }

  if (verb === "edit") {
    return form(yield* loadSpaceEdit(event, spaceKey, context.translator));
  }

  if (verb === "do/copy") {
    const copy = yield* loadSpaceCopy(event, sphere.id, spaceKey);

    return SpaceCopyPage.$match(copy, {
      Missing: missing,
      NoTargets: () =>
        Routed.Redirect({
          flashes: [
            {
              level: "warning",
              text: context.translator.t(
                "No other events available to copy to."
              ),
            },
          ],
          location: list,
          status: 302,
        }),
      Ready: ({ flags }) => at(PanelPageFlags.SpaceCopy({ flags })),
    });
  }

  return notFound(context);
});

const routeEventPage = Effect.fn("PanelRouter.routeEventPage")(
  function* routeEventPage(
    context: RequestContext,
    chrome: PanelChrome,
    rest: readonly string[]
  ) {
    const { slug } = chrome.event;
    const section = rest.join("/");

    const at = (activeNav: PanelNav, pageFlags: PageFlagsType) =>
      panelPage(context, { activeNav, chrome, page: pageFlags });

    if (rest.length === 0) {
      const stats = yield* (yield* PanelStore).eventStats(chrome.event.id);

      return at(
        "index",
        PanelPageFlags.Dashboard({
          flags: {
            ...stats,
            totalSessions: stats.pendingProposals + stats.scheduledSessions,
          },
        })
      );
    }

    if (section === "cfp") {
      return at(
        "cfp",
        PanelPageFlags.Cfp({ flags: yield* loadCfp(context, chrome.event) })
      );
    }

    if (section === "cfp/create") {
      return at(
        "cfp",
        PanelPageFlags.CategoryForm({
          flags: yield* loadCategoryCreate(chrome.event),
        })
      );
    }

    if (
      rest.length === 2 &&
      rest[0] === "cfp" &&
      !cfpSubpages.has(rest[1] ?? "")
    ) {
      const form = yield* loadCategoryEdit(chrome.event, rest[1] ?? "");

      return Option.match(form, {
        onNone: () =>
          redirect(
            `/panel/event/${slug}/cfp/`,
            context.translator.t("Category not found.")
          ),
        onSome: (flags) => at("cfp", PanelPageFlags.CategoryForm({ flags })),
      });
    }

    if (section === "settings") {
      return at(
        "settings",
        PanelPageFlags.EventSettings({
          flags: yield* loadEventSettings(chrome.event),
        })
      );
    }

    if (section === "settings/proposals") {
      return at(
        "settings",
        PanelPageFlags.ProposalSettings({
          flags: yield* loadProposalSettings(chrome.event),
        })
      );
    }

    if (section === "timetable") {
      return at(
        "timetable",
        PanelPageFlags.Timetable({
          flags: yield* loadTimetable(context, chrome.event),
        })
      );
    }

    if (section === "tracks") {
      return at(
        "tracks",
        PanelPageFlags.Tracks({ flags: yield* loadTracks(chrome.event) })
      );
    }

    if (section === "tracks/create") {
      const form = yield* loadTrackForm(chrome.event, Option.none());

      return Option.match(form, {
        onNone: () => notPorted(context),
        onSome: (flags) => at("tracks", PanelPageFlags.TrackForm({ flags })),
      });
    }

    if (rest.length === 3 && rest[0] === "tracks" && rest[2] === "edit") {
      const form = yield* loadTrackForm(
        chrome.event,
        Option.fromNullishOr(rest[1])
      );

      return Option.match(form, {
        onNone: () =>
          redirect(
            `/panel/event/${slug}/tracks/`,
            context.translator.t("Track not found.")
          ),
        onSome: (flags) => at("tracks", PanelPageFlags.TrackForm({ flags })),
      });
    }

    if (rest[0] === "venues") {
      return yield* routeVenues(context, chrome, rest.slice(1));
    }

    if (rest[0] === "proposals") {
      return yield* routeProposals(context, chrome, rest.slice(1));
    }

    if (rest[0] === "facilitators") {
      return yield* routeFacilitators(context, chrome, rest.slice(1));
    }

    return notPorted(context);
  }
);

const routeEvent = Effect.fn("PanelRouter.routeEvent")(function* routeEvent(
  context: RequestContext,
  slug: string,
  rest: readonly string[]
) {
  const chrome = yield* loadPanelEventChrome({ mode: "read", slug }).pipe(
    Effect.asSome,
    Effect.catchTag("NotFound", () => Effect.succeedNone)
  );

  if (Option.isNone(chrome)) {
    return eventMissing(context);
  }

  return yield* routeEventPage(context, chrome.value, rest);
});

const routeIndex = Effect.fn("PanelRouter.routeIndex")(function* routeIndex() {
  const sphere = yield* CurrentSphere;
  const events = yield* (yield* EventStore).listBySphere(sphere.id);

  return Option.match(Option.fromNullishOr(events[0]), {
    onNone: () => redirect("/panel/events/new/"),
    onSome: (event) => redirect(`/panel/event/${event.slug}/`),
  });
});

const routeSphereSettings = Effect.fn("PanelRouter.routeSphereSettings")(
  function* routeSphereSettings(context: RequestContext) {
    const sphere = yield* CurrentSphere;
    const events = yield* (yield* EventStore).listBySphere(sphere.id);

    return page(
      EffectUiPage.Panel({
        chrome: {
          activeNav: "sphere-settings",
          currentEvent: Option.none(),
          events: events.map((event) => ({
            name: event.name,
            slug: event.slug,
          })),
          locale: context.translator.locale,
        },
        page: PanelPageFlags.SphereSettings({
          flags: yield* loadSphereSettingsPage(),
        }),
      })
    );
  }
);

const routeEventCreate = Effect.fn("PanelRouter.routeEventCreate")(
  function* routeEventCreate(context: RequestContext) {
    const sphere = yield* CurrentSphere;
    const events = yield* (yield* EventStore).listBySphere(sphere.id);

    const latest = Array.reduce(events, Option.none<Event>(), (found, event) =>
      Option.isSome(found) &&
      !DateTime.isGreaterThan(event.startTime, found.value.startTime)
        ? found
        : Option.some(event)
    );

    return page(
      EffectUiPage.Panel({
        chrome: {
          activeNav: "event-create",
          currentEvent: Option.none(),
          events: events.map((event) => ({
            name: event.name,
            slug: event.slug,
          })),
          locale: context.translator.locale,
        },
        page: PanelPageFlags.EventCreate({
          flags: {
            events: events.map((event) => ({ id: event.id, name: event.name })),
            latestId: latest.pipe(Option.map((event) => event.id)),
          },
        }),
      })
    );
  }
);

export const routePanel = Effect.fn("PanelRouter.route")(function* routePanel(
  context: RequestContext
) {
  const { pathname } = context.url;

  if (!pathname.endsWith("/")) {
    return Routed.Redirect({
      location: `${pathname}/${context.url.search}`,
      status: 301,
    });
  }

  const parts = pathname
    .split("/")
    .filter((part) => part !== "")
    .slice(1);

  return yield* Effect.gen(function* routeGated() {
    const refused = yield* gate(context, "read");

    if (Option.isSome(refused)) {
      return refused.value;
    }

    if (pathname === SPHERE_SETTINGS_PATH) {
      return yield* routeSphereSettings(context);
    }

    if (parts.length === 0) {
      return yield* routeIndex();
    }

    const [kind, slug, ...rest] = parts;

    if (kind === "events" && slug === "new" && parts.length === 2) {
      return yield* routeEventCreate(context);
    }

    if (kind === "event" && slug !== undefined) {
      return yield* routeEvent(context, slug, rest);
    }

    return notPorted(context);
  }).pipe(
    Effect.catchTag("PanelAccessDenied", () =>
      Effect.succeed(
        redirect(
          "/",
          context.translator.t(
            "You don't have permission to access the backoffice panel."
          )
        )
      )
    ),
    providePanelServices(context)
  );
});

export { notFound };
