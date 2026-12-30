# Architecture

> Historical reference from the two-backend checkout. Use
> [current verification commands](../LOCAL_DEV.md) for Rust.
> Legacy commands require the [0214 checkout].

[0214 checkout]: https://github.com/zagrajmy/ludamus/tree/b44151cbc1d23e31d9c74e3a139bd5f3509c3f13

Codebase map. The `glimpse` plugin owns layer/import/slicing rules
([setup](../LOCAL_DEV.md)); importlinter enforces import boundaries.

## Layers

| Layer | Purpose |
| --- | --- |
| `pacts/{noun}.py` | Protocols, Pydantic DTOs, errors, enums, TypedDicts |
| `specs/{noun}.py` | Pure business invariants, consumed only by mills |
| `mills/{noun}.py` | Django-free services and business logic |
| `links/` | Repositories, UoW, external clients |
| `gates/` | Views, forms, URLs, templatetags |
| `inits/` | DI and middleware |
| `edges/` | Settings, wsgi/asgi; outside GLIMPSE |

## Repository Pattern

Repositories implement pacts protocols, translate adapter failures into
domain errors, and return DTOs for entity data (scalars such as `bool` are
fine). ORM models stay internal to links.

## Links Layout

Slice by adapter/kind, not entity. In `links/db/django/`, start with
`models.py` and `repositories.py`; split each at ~1000 lines into packages,
keeping the public facade unchanged. Django model packages re-export models
for app loading. External callers import repositories through
`ludamus.links.db.django`, never models. Per-entity modules are an escape
hatch for disproportionately large repositories. See glimpse's Growing rules.

## Repository Registry

`inits/repositories.py`: flat registry of cached repository properties;
bucket when leaf count exceeds ~12. Gates never import it.

## Services (mills)

Services depend on specific repo protocols and `TransactionProtocol`,
not the full UoW or concrete repos. They own `atomic()` and return DTOs.

### Mills layout

Promote `mills/{noun}.py` at ~1000 lines. Slice by view-facing service
(e.g. `mills/propose/importing.py`, `import_log.py`, `field_layout.py`,
`personal_data_fields.py`). Group methods used together in views.
Extract pure functions into modules (e.g. `mapping.py`); extract shared
repo-bearing machinery into internal collaborators (e.g. `ImportEngine` in
`engine.py`) with no service protocol or transaction ownership.
`pacts/{noun}.py` stays one module with a protocol per service.

## Services Tree

`inits/services.py` wires cached service properties;
`pacts/services.py` defines `ServicesProtocol`.
`ServiceInjectionMiddleware` attaches the flat `request.services` namespace.

## Views

Parse forms, call `request.services.<service_name>`, render DTOs.
Use `RootRequestProtocol` or narrower request types (e.g. `PanelRequest`).
Views do not instantiate services, access repos or own transactions.

## Specs

Pure noun-sliced invariants, no IO or Django. Pacts define structures;
specs supply values. Only mills import specs.

## Nouns

Slice by **noun**, cut by **verb**; gates slice by **page**. A noun is a
fat data cow: the model cluster everything else hangs off. A verb is an
activity (`enroll`, `propose`, `schedule`, `present`) — its modules hold
the records and logic of actions, not first-class data. No catch-all
verbs (`manage`, `organize`): a cut must name a real activity — if you
can't name one, the file isn't too big yet. Gates mirror the sitemap
(a page or page group plus its action views); mills mirror the domain.

The old **subdomain** / **bounded context** vocabulary is banned.
Some directory, URL, template, and test paths still carry the legacy subdomain
names; they are renamed opportunistically, tracked by the
`old-subdomain-files` tingle metric. New code slices by noun.

| Legacy subdomain | Noun      | Scope                                                      |
| ---------------- | --------- | ---------------------------------------------------------- |
| Chronology       | event     | Scheduling, venues, enrollment, public event pages         |
| Submissions      | event     | Proposal intake: CFP config, curation, `Session` lifecycle |
| Crowd            | user      | Authentication, profiles, delegate accounts                |
| Multiverse       | sphere    | Sphere and concepts depending only on Sphere               |
| Notice Board     | encounter | Informal gatherings decoupled from events                  |
| — (RFC 0001)     | party     | The drużyna: a group that plays and may enroll together    |
| —                | listing   | Looking-for-group board on the root sphere                 |

---

### event

The fattest noun — legacy `chronology` and `submissions` both map here,
which dissolves the old ownership split: proposal intake writes `Session`,
scheduling and enrollment read it, all inside one noun. Verb cuts as it
grows: `propose` (CFP config, proposals, facilitators), `enroll`,
`schedule` (venues, tracks, timetable), `present` (public
pages, printing).

Seat arithmetic lives in `pacts/enrollment.py`, the one module links,
mills and gates all read: `SessionSeatsDTO` (a session's cap, seats left and
fullness, from the stored limit, the open windows' share and the seats
taken), `seat_cap`, and the window rules `window_is_open` (`[start, end)`)
and `allowance_windows`. Links supply only those facts;
`EnrollmentPolicy` (mills) answers the per-actor question with the same
`seat_cap`. `SessionManager.conflicted_user_ids` still sits on the model.

**Seat lock order.** Every transaction that decides a seat takes, before
it reads what it decides on, the steps below. Most lock `User` rows
themselves: the member enroll batch (`MemberEnrollmentService.submit`:
enroll, waitlist, cancel, held seats, guests) and anonymous `enroll` and
`cancel`, both through `SeatDesk` (`mills/enrollment_seats.py`),
`lock_and_read_state` for promotion, `_read_locked_party` (behind
`_claim`, `decline_offer` and `expire_offer`, before it locks the offer's
participation rows). The proposal edit
and the timetable move take only the `Session` row and leave the `User`
rows to the refill they end with.

1. the `Session` row (`select_for_update`, `SeatDesk.lock_session` on the
   enroll paths), and no other `Session` row;
2. `lock_seat_holders` in `links/db/django/enrollment.py`: one
   `SELECT … FOR NO KEY UPDATE OF` on `User`, ordered by pk, covering the people
   whose seats it decides, their pass owners (the manager of a login-less
   companion), and, when it may refill the session in the same transaction,
   the session's waiters and their owners;
3. then the checks (`conflicted_user_ids`, the pass allowance, capacity)
   and the writes (`SeatRepositoryProtocol.seat` / `release`).

Production runs `ATOMIC_REQUESTS`, so a refill after a cancel or a claim
(`fill_freed_seats`) runs in the request's transaction: that is why the
cancel, claim and anonymous-cancel paths lock the waiters up front, so the
refill's own lock statement asks only for rows the transaction holds. A
transaction never waits for a `Session` row while holding `User` rows, and
asks for `User` rows in one ordered statement, so the order cannot
deadlock. Every other statement that locks more than one `User` row takes
them in pk order too (`lock_owned_companions`), or a party edit could take
two companions in the opposite order to an enroll seating both. The lock
is `FOR NO KEY UPDATE`, which conflicts with itself and with an `UPDATE` of
the row but not with the `FOR KEY SHARE` a foreign key
to the user takes: rows written for anyone (a notification, a panel log row,
a participation) never wait on it and hold nothing it waits for. An
`UPDATE` of a `User` row inside a seat transaction does wait on it, so it
must touch only people in the statement and come after it: the anonymous
rename runs after the locks for that reason. A seat transaction takes a
person's `User` row before their `SessionParticipation` rows, so anything
outside one that deletes or rewrites someone's participation rows takes
their `User` row first: removing a companion (`CompanionRepository.delete`,
whose cascade deletes the rows) locks the companion before the delete.
`formal/enrollment` proves no double booking and no overspent passes under
this order; the `verify-enrollment-seats` skill keeps the model in step.

#### Pages: Events feed

The sphere's front page and its only feed: announcements, then upcoming
events and the encounters this visitor may see merged chronologically, then
the past. `/` redirects here.

- **URLs:** `/events/` (`web:events`); `/timeline/` and `/encounters/`
  redirect to it
- **Views:** `gates/web/django/events.py` — `EventsPageView`, with the merge
  in `_merge()` and the item shapes `FeedEvent` / `FeedEncounter`
- **Templates:** `templates/index.html`, `components/feed_grid.html`,
  `components/event_card.html`, `components/encounter_card.html`
- **Services:** `events.list_for_sphere()`, `encounters.list_feed()`,
  `announcements.list_published()`

#### Pages: Public event pages

What visitors see: event details, session list, session cards.

- **URLs:** `/chronology/event/<slug>/` (namespace `chronology`)
- **Views:** `gates/web/django/event/page.py` — `EventPageView`, reading
  through `services.event_schedule` (`mills/event_schedule.py`)
- **Templates:** `templates/event/event.html`,
  `_session_card.html`, `session_tags_cloud.html`
- **DTOs:** `EventDTO`, `SessionDTO`, `SessionListItemDTO`, `TrackDTO`

#### Pages: Event maps

Venue plans an organizer uploads (a site plan, a floor), each tied to the
spaces it shows. One page for everyone: viewers see the plans with a file
tree of their venues linking into the schedule filtered to that venue;
organizers see the same page plus "Add map", per-map edit and delete, and
"Attach or detach venue", each an addressable modal. The panel sidebar only links
here. The hero and session modal link into it.

- **URLs:** `/chronology/event/<slug>/maps/` (page),
  `…/maps/do/add`, `…/maps/<pk>/do/edit`, `…/maps/<pk>/do/attach`,
  `…/maps/<pk>/do/delete` (organizer actions)
- **Views:** `gates/web/django/event/maps.py` — `EventMapsPageView` and the
  four action views; writes check `panel_access(request).allows(PANEL_WRITE)`
  on arrival
- **Templates:** `templates/event/maps.html`, `_map_card.html`,
  `_map_tree_node.html`, `_session_map_link.html`
- **Service:** `EventMapsService` (`mills/maps.py`) — scopes every pk to the
  event; builds each map's venue tree with the `?space=` filter per node;
  `map_pk_for_space` resolves a room to the map of its nearest mapped
  ancestor, so a room inherits its venue's plan
- **DTOs:** `EventMapRecordDTO` (repository row), `EventMapDTO` (with the
  tree), `MapTreeNodeDTO` (`pacts/maps.py`)
- **Model:** `EventMap` (`event_map`, m2m to `Space`)

#### Pages: Proposal wizard

The multi-step wizard through which facilitators submit session proposals.

- **URLs:** `/chronology/session/propose/` (namespace `session`)
- **Views:** `gates/web/django/event/views.py` —
  `ProposeSessionPageView` and component views for each wizard step
  (category, personal data, availability, session details, review, submit)
- **Templates:** `templates/event/propose/`
- **Service:** `ProposeSessionService` — resolves field requirements per
  category, creates `Facilitator`, persists `Session` and field values,
  rate-limits by IP
- **DTOs:** `ProposalCategoryDTO`, `SessionFieldRequirementDTO`,
  `PersonalFieldRequirementDTO`, `AvailabilityDTO`,
  `FacilitatorDTO`, `SessionData`

#### Pages: Enrollment

Session sign-ups for authenticated users and anonymous attendees;
proposal acceptance by organizers.

- **URLs:** `/chronology/session/<id>/enrollment/`,
  `/chronology/session/<id>/accept/`, `/chronology/anonymous/`
- **Views:** `gates/web/django/event/enroll.py` — `SessionEnrollPageView`
  (form in `enroll_forms.py`); `gates/web/django/event/` —
  `SessionEnrollmentAnonymousPageView`, `ProposalAcceptPageView`,
  `EventAnonymousActivateActionView`, `AnonymousLoadActionView`,
  `AnonymousResetActionView`
- **Templates:** `templates/event/enroll_select.html`,
  `anonymous_enroll.html`, `anonymous_manage.html`, `accept_proposal.html`
- **Services:** `MemberEnrollmentService` (`mills/enrollment_member.py`:
  the page's roster and moves, the pass check, the seat batch),
  `AcceptProposalService` (transitions session → ACCEPTED, creates
  `AgendaItem`), `AnonymousEnrollmentService` (code-based enrollment); both
  enrollment services take seats through `SeatDesk`
- **DTOs:** `EnrollmentConfigDTO`, `UserEnrollmentConfigDTO`,
  `VirtualEnrollmentConfig`, `AgendaItemDTO`

#### Pages: Panel (event-scoped)

The organiser backoffice: event configuration, scheduling, venues,
enrollment administration, intake configuration, and curation — one page
group, no ownership split.

- **URLs:** `/panel/event/<slug>/…` (namespace `panel`), configured in
  `gates/web/django/event/panel/urls.py`
- **Views:** `gates/web/django/event/panel/views/`. Each module owns one page or
  closely related page group.
- **Templates:** `templates/panel/`
- **Services:** `EventPanelService` loads the shared event-scoped navigation
  context through repository protocols; focused page services own page reads and
  writes. Legacy pages still use `PanelService` for cascade-safe deletion until
  they migrate.
- **Confirmations tab:** `EventConfirmationsService` (`mills/event.py`) tracks
  post-schedule confirmation — an event dashboard, and per track the
  facilitator → contact email → session status tree the organiser works
  through. Its reads are flat repository rows assembled in Python, so the query
  count stays constant; grouping order lives in `specs/confirmations.py`.

<!-- markdownlint-disable MD013 -->

| Area                 | Views                                                                   | Templates                                                   |
| -------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| Proposal categories  | `panel/views/cfp.py`, `panel/views/proposal_category_settings.py`       | `cfp-*.html`                                                |
| Proposals / sessions | `panel/views/proposals.py`                                              | `proposal-*.html`                                           |
| Personal data fields | `panel/views/personal_data_fields.py`                                   | `personal-data-field-*.html`                                |
| Session fields       | `panel/views/session_fields.py`                                         | `session-field-*.html`                                      |
| Facilitators         | `panel/views/facilitators.py`                                           | `facilitator-*.html`                                        |
| Event settings       | `panel/views/event_settings.py`                                         | `settings.html`                                             |
| Enrollment settings  | `panel/views/enrollment_settings.py`                                    | `enrollment-*.html`                                         |
| Tracks               | `panel/views/tracks.py`                                                 | `track-*.html`                                              |
| Venues (Space tree)  | `panel/views/venues.py`                                                 | `spaces.html`, `_space_tree_node.html`, `space-*.html`      |
| Confirmations        | `panel/views/confirmations.py`                                          | `timetable-confirmations.html`, `parts/confirmation-*.html` |

<!-- markdownlint-enable MD013 -->

---

### sphere

Legacy name: `multiverse`. Sphere-scoped configuration shared across the
events that live under a sphere. Holds `Sphere` itself plus anything that
depends only on Sphere (no Event coupling).

#### Pages: Panel (sphere-scoped)

Sphere-scoped backoffice for sphere managers. Parallel to the event panel
and shares the panel access mixin (`gates/web/django/panel.py`) without
the event resolution `EventPanelMixin` adds.

- **URLs:** `/multiverse/sphere/<slug>/…` (namespace `multiverse:panel`)
- **Views:** `gates/web/django/sphere/panel/views/…`
- **Templates:** `templates/sphere/panel/`
- **Pacts/Mills/Specs:** `pacts/sphere.py`, `mills/sphere.py`
  (legacy module names; new cuts use `sphere`)
- **Access:** `SphereAccessMixin` (the panel access check, scoped to the sphere)
- **First feature:** sphere-scoped import-connections CRUD
  ("Połączenia importu" subpage)

#### Pages: Team and invitations

Who runs a sphere (`SphereMembership`: Manager or Comms) and the single-use
links that add to it (`SphereInvitation`, expiring after
`specs.permissions.INVITATION_LIFETIME`, withdrawable while open).

- **URLs:** `/multiverse/panel/team/…` (`multiverse:panel:team*`) and the
  landing page `/multiverse/join/<token>/` (`multiverse:join`), which stays
  open in a private sphere so an invitee can reach it
- **Views:** `gates/web/django/sphere/team.py`
- **Templates:** `templates/sphere/panel/team.html`,
  `templates/sphere/join.html`
- **Pacts/Mills/Links:** `pacts/team.py`, `mills/team.py`,
  `links/db/django/team.py`; lifetime in `specs/permissions.py`

`Sphere` ORM models and repositories continue to live in
`links/db/django/models.py` and `links/db/django/repositories.py` per the
split-when-big rule; they are not moved into a sphere-named file.

---

### encounter

Legacy name: `notice_board`. Informal social gathering system, decoupled
from the formal event/session lifecycle.

#### Pages: Encounters

Users create one-off encounters (game sessions, meetups) and others RSVP
to join them. There is no encounters index: they are listed on the events
feed (see Pages: Events), alongside the sphere's events. What remains here
is the create/edit forms, the public share page, RSVP actions, and calendar
exports.

The sphere setting `encounters_policy` (`none` / `managers` / `everyone`)
decides who may create one; `none` turns the feature off and 404s every
route below.

- **URLs:** `/encounters/create/`, `/encounters/<pk>/edit/` (authenticated),
  `/e/<share_code>/` (public, namespace `notice-board`). `/encounters/`
  itself redirects to the events feed.
- **Views:** `gates/web/django/encounter/views.py` —
  `EncounterCreatePageView`, `EncounterEditPageView`,
  `EncounterDeleteActionView`, `EncounterDetailPageView`,
  `EncounterRSVPActionView`, `EncounterCancelRSVPActionView`,
  `EncounterQrView`, `EncounterIcsView`, all behind `_EncounterGate`
- **Templates:** `templates/encounter/`
- **Service:** `EncounterService` — `build_detail()` (encounter + RSVPs +
  computed availability), `list_feed()` (what a given visitor may see:
  listed encounters plus their own and their RSVPs), `can_create()`,
  `enabled()`
- **DTOs:** `EncounterDTO`, `EncounterRSVPDTO`, `EncounterDetailResult`,
  `EncounterIndexItem`, `EncounterFeed`, `EncounterData`
- **Repositories:** `EncounterRepository`, `EncounterRSVPRepository`
- **External integrations:** Google Calendar and Outlook deep links,
  iCalendar `.ics` export, QR code generation

---

### listing

A post on the looking-for-group board (epic #1491): a GM, a player or a group
says whom they seek, what they will do and when.

#### Pages: Board

The board lives on the root sphere only; every route 404s elsewhere. Anyone
reads open listings; an author also sees their drafts and closed ones. A
listing goes draft → open → closed, and a daily sweep closes one left open
for 30 days. Reopening restarts that clock.

- **URLs:** `/board/` (public), `/board/<pk>/` (public; a draft only to its
  author), `/board/mine/`, `/board/create/`, `/board/<pk>/edit/`,
  `/board/<pk>/do/publish|close|reopen` (authenticated), namespace `board`
- **Views:** `gates/web/django/board/views.py`, all behind `_BoardGate`
- **Templates:** `templates/board/`
- **Service:** `ListingService` — `create()`, `update()`, `publish()`,
  `close()`, `reopen()`, `board()`, `authored()`, `close_stale()`; it stores
  the picked tags only. `TagService.picker()` feeds the form.
- **DTOs:** `ListingDTO`, `ListingWriteDict`, `ListingCreateDict`
- **Repositories:** `ListingRepository`

---

### user

Legacy name: `crowd`. Authentication, user profiles, and delegate
accounts.

#### Pages: Auth

Auth0 OAuth login/logout. State token management and JWT validation;
user upsert on callback.

- **URLs:** `/crowd/auth0/` (namespace `auth0`), `/crowd/login-required/`,
  `/auth-error/` (the Auth0 tenant's error page setting points at it)
- **Views:** `gates/web/django/user/auth.py` — `Auth0LoginActionView`,
  `Auth0LoginCallbackActionView`, `Auth0LogoutActionView`,
  `Auth0LogoutRedirectActionView`; `gates/web/django/auth_pages.py` —
  `login_required_page`, `auth_error_page`
- **Templates:** `templates/user/login_required.html`,
  `templates/user/auth_error.html`
- **Service:** `CrowdAuthService` (`request.services.crowd_auth`) — user
  provisioning on callback, identity sync, sphere-domain checks
- **External integration:** Auth0 PKCE/state OAuth flow

#### Pages: Profile

User profile management and delegate (connected) accounts.

- **URLs:** `/crowd/profile/`, `/crowd/profile/connected-users/` and
  `/crowd/claim/<token>/`
- **Views:** `gates/web/django/user/profile.py` — `ProfilePageView`,
  `ProfileAvatarPageView`, `ProfileShadowbanPageView`,
  `ProfileConnectedUsersPageView`,
  `ProfileConnectedUserUpdateActionView`,
  `ProfileConnectedUserDeleteActionView`,
  `ProfileConnectedUserClaimLinkActionView`, `ClaimPageView`
- **Templates:** `templates/user/user/edit.html`, `avatar.html`,
  `parties.html`, `shadowbans.html`, `user/claim.html`
- **Services:** `ProfileService` (self-profile reads/updates and avatar
  preferences), `CompanionsService` (connected-user
  CRUD), `ClaimService` (issue/redeem claim links), `ShadowbanService`
- **DTOs:** `UserDTO`, `ConnectedUserDTO`, `AvatarPageDTO`, `UserData`,
  `UserType` (`ACTIVE` / `CONNECTED` / `ANONYMOUS`)
- **Repositories:** `UserRepository`, `ConnectedUserRepository`
- **External integration:** `MembershipApiClient` (`links/ticket_api.py`)
  — fetches enrollment quotas; Gravatar (`links/gravatar.py`) —
  email-hash avatar

---

### party

The drużyna: a group that plays and enrolls together. Real members start
at `ACCEPT_INVITES` and may grant direct signup. Party CRUD, membership
invites, consent, and the companion (login-less member) lifecycle. See
RFC 0001. Already noun-named: `pacts/party.py`, `mills/party.py`,
`links/db/django/party.py`.

---

## Noun → Models

ORM models — in `links/db/django/models.py` — mapped to the noun that
owns them.

<!-- markdownlint-disable MD013 -->

| Noun      | Models                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| user      | `User`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| sphere    | `Sphere`, `Connection`, `ExternalTool`                                                                                                                                                                                                                                                                                                                                                                                                          |
| encounter | `Encounter`, `EncounterRSVP`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| party     | `Party`, `PartyMembership`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| listing   | `Listing`, `TagCategory`, `Tag`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| event     | `Event`, `EventSettings`, `EventProposalSettings`, `Session`, `ProposalCategory`, `Facilitator`, `PersonalDataField`, `PersonalDataFieldOption`, `PersonalDataFieldValue`, `SessionField`, `SessionFieldOption`, `SessionFieldRequirement`, `SessionFieldValue`, `Venue`, `Area`, `Space`, `EventMap`, `Track`, `AgendaItem`, `ScheduleChangeLog`, `EnrollmentConfig`, `UserEnrollmentConfig`, `DomainEnrollmentConfig`, `SessionParticipation` |

<!-- markdownlint-enable MD013 -->

Notes:

- The old Submissions/Chronology ownership split over `Session` is gone —
  proposal intake writes it, scheduling and enrollment read it, all
  inside the event noun. The remaining debt is the enrollment behaviour
  still living on the `Session` model (see the event section).
