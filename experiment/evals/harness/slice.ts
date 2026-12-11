export interface SliceArea {
  readonly area: string;
  readonly specs: readonly string[];
}

export const sliceAreas: readonly SliceArea[] = [
  {
    area: "Shell, feed, static pages",
    specs: [
      "feed-cards",
      "unlisted-events",
      "page-title",
      "footer-license",
      "content-pages",
      "theme-color",
      "sphere-logo",
      "about",
      "landing",
    ],
  },
  {
    area: "Event page",
    specs: [
      "event-details",
      "event-hero",
      "event-time",
      "event-description",
      "event-filters",
      "event-multiselect",
      "event-schedule-views",
      "event-schedule-folding",
      "event-schedule-rail",
      "event-slot-headers",
      "session-tags-cloud",
      "seat-label",
      "event-location-crumbs",
      "event-propose-entry",
      "link-preview",
      "proposal-status-badge",
      "markdown-sanitising",
      "worst-case",
      "event-details.webkit",
      "event-multiselect.webkit",
      "event-schedule-views.webkit",
      "public-host-name",
      "session-modal-cover",
    ],
  },
  {
    area: "Enrollment",
    specs: [
      "enroll-states.auth",
      "waiting-list.auth",
      "promotion.auth",
      "enrollment-banner.auth",
      "resign-after-close.auth",
      "session-bookmark-signed-out.auth",
      "signup-age.auth",
      "party-refusals.auth",
      "party-companion.auth",
      "anonymous-enrollment",
      "capacity-promotion.auth",
      "host-enrollment.auth",
      "party-enrollment.auth",
    ],
  },
  {
    area: "Proposal wizard",
    specs: [
      "anonymous-proposal",
      "dynamic-fields",
      "write-in-fields",
      "proposal-duration",
      "proposal-form-layout",
      "uncategorized-proposal",
      "propose-reuse.auth",
      "discord-proposal.auth",
      "slot-availability",
    ],
  },
  {
    area: "Panel core",
    specs: [
      "panel",
      "panel-crud",
      "panel-tracks",
      "proposal-cards",
      "proposal-status-filter",
      "proposal-delete-restore",
      "proposal-accept",
      "cover-images",
      "panel-tracks.webkit",
      "proposal-bulk-review",
      "proposal-orphan-answers",
    ],
  },
];

export const outOfSliceAreas: readonly SliceArea[] = [
  {
    area: "Parley chat",
    specs: [
      "parley.auth",
      "parley-actions.auth",
      "parley-blocks.auth",
      "parley-conversations.auth",
      "parley-history.auth",
      "parley-lifecycle.auth",
      "parley-mention-emails.auth",
      "parley-mentions.auth",
      "parley-moderation.auth",
      "parley-phone.auth",
      "parley-reactions.auth",
      "parley-rooms.auth",
      "parley-thread.auth",
    ],
  },
  {
    area: "Profile, dashboard, notifications",
    specs: [
      "avatar-fallback.auth",
      "avatar-upload.auth",
      "confirmations",
      "dashboard.auth",
      "language-switch.auth",
      "notifications.auth",
      "privacy-revocation.auth",
      "profile-edit.auth",
      "profile-sheet.auth",
      "profile-verification.auth",
      "profile.auth",
      "subscriptions.auth",
    ],
  },
  {
    area: "Guilds and facilitators",
    specs: [
      "facilitator-guild",
      "facilitator-merge",
      "facilitator-merge-target",
      "guild-roster",
      "guilds",
    ],
  },
  {
    area: "Timetable, venues, maps",
    specs: [
      "event-maps",
      "konwencik-export",
      "panel-programme-space-order",
      "panel-space-tree",
      "panel-venue-menu.webkit",
      "timetable",
      "timetable-conflict-count",
      "timetable-problems",
      "timetable-publish",
      "timetable-room-overlap",
    ],
  },
  {
    area: "Tickets and discounts",
    specs: [
      "panel-discounts",
      "panel-tickets",
      "ticket-guest",
      "ticket-sales.auth",
    ],
  },
  {
    area: "Event administration",
    specs: [
      "cover-designer",
      "cover-designer.auth",
      "event-deletion.auth",
      "mcp-oauth",
      "mcp-token",
      "nav-progress",
      "navbar-panel-link",
      "organize-choice",
      "panel-enrollment-window",
      "panel-event-create",
      "panel-event-create.webkit",
      "panel-event-visibility",
      "panel-export",
      "sphere-invitations.auth",
      "staging-inbox.auth",
      "tool-page",
    ],
  },
  {
    area: "Encounters and boards",
    specs: [
      "board.auth",
      "encounter-rsvp.auth",
      "markdown-editor.auth",
      "notice-board.auth",
    ],
  },
  {
    area: "Safety and staff",
    specs: [
      "csp-violations",
      "csp-violations.auth",
      "modal-surfaces.auth",
      "modal-transition-abort",
      "replay-masking.auth",
      "report-content",
      "session-edit.auth",
      "staff-cases.auth",
    ],
  },
  {
    area: "Design system and chrome",
    specs: [
      "combobox-state.webkit",
      "command-menu",
      "command-menu.auth",
      "consent-banner",
      "design",
      "landing-print-transition",
      "print-flow",
      "print-page",
      "session-tags-cloud.webkit",
      "sound",
      "viewport-shell.webkit",
    ],
  },
];

export const specFileOf = (spec: string) => `${spec}.spec.ts`;

const areasBySpecFile = (areas: readonly SliceArea[]) =>
  new Map(
    areas.flatMap(({ area, specs }) =>
      specs.map((spec) => [specFileOf(spec), area] as const)
    )
  );

const inSliceBySpecFile = areasBySpecFile(sliceAreas);

const outOfSliceBySpecFile = areasBySpecFile(outOfSliceAreas);

export const sliceAreaOf = (specFile: string) =>
  inSliceBySpecFile.get(specFile);

export const outOfSliceAreaOf = (specFile: string) =>
  outOfSliceBySpecFile.get(specFile);

export const classifiedSpecFiles = () => [
  ...inSliceBySpecFile.keys(),
  ...outOfSliceBySpecFile.keys(),
];

export const classificationProblems = (onDisk: readonly string[]) => {
  const classified = classifiedSpecFiles();

  return {
    ambiguous: classified.filter(
      (file) => inSliceBySpecFile.has(file) && outOfSliceBySpecFile.has(file)
    ),
    deleted: classified.filter((file) => !onDisk.includes(file)),
    unclassified: onDisk.filter((file) => !classified.includes(file)),
  };
};
