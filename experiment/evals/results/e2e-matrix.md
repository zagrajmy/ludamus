# E2E matrix

Counts are passed / failed / skipped tests per spec file, chromium and chromium-auth projects, against the same seeded `dev.e2e.sqlite3`. A flaky test counts as passed and is called out. `not run` means the file has no test in these projects (webkit-only specs) or the run was filtered.

- new: http://localhost:8000, filtered to --workers=2 about.spec.ts anonymous-enrollment.spec.ts anonymous-proposal.spec.ts capacity-promotion.auth.spec.ts content-pages.spec.ts cover-images.spec.ts discord-proposal.auth.spec.ts dynamic-fields.spec.ts enroll-states.auth.spec.ts enrollment-banner.auth.spec.ts event-description.spec.ts event-details.spec.ts event-details.webkit.spec.ts event-filters.spec.ts event-hero.spec.ts event-location-crumbs.spec.ts event-multiselect.spec.ts event-multiselect.webkit.spec.ts event-propose-entry.spec.ts event-schedule-folding.spec.ts event-schedule-rail.spec.ts event-schedule-views.spec.ts event-schedule-views.webkit.spec.ts event-slot-headers.spec.ts event-time.spec.ts feed-cards.spec.ts footer-license.spec.ts host-enrollment.auth.spec.ts landing.spec.ts link-preview.spec.ts markdown-sanitising.spec.ts page-title.spec.ts panel-crud.spec.ts panel-tracks.spec.ts panel-tracks.webkit.spec.ts panel.spec.ts party-companion.auth.spec.ts party-enrollment.auth.spec.ts party-refusals.auth.spec.ts promotion.auth.spec.ts proposal-accept.spec.ts proposal-bulk-review.spec.ts proposal-cards.spec.ts proposal-delete-restore.spec.ts proposal-duration.spec.ts proposal-form-layout.spec.ts proposal-orphan-answers.spec.ts proposal-status-badge.spec.ts proposal-status-filter.spec.ts propose-reuse.auth.spec.ts public-host-name.spec.ts resign-after-close.auth.spec.ts seat-label.spec.ts session-bookmark-signed-out.auth.spec.ts session-modal-cover.spec.ts session-tags-cloud.spec.ts signup-age.auth.spec.ts slot-availability.spec.ts sphere-logo.spec.ts theme-color.spec.ts uncategorized-proposal.spec.ts unlisted-events.spec.ts waiting-list.auth.spec.ts worst-case.spec.ts write-in-fields.spec.ts, finished 2026-12-07T10:34:16.710Z, projects chromium + chromium-auth, 882s, Playwright exit 1
- baseline: http://localhost:8000, filtered to --workers=2 about.spec.ts anonymous-enrollment.spec.ts anonymous-proposal.spec.ts capacity-promotion.auth.spec.ts content-pages.spec.ts cover-images.spec.ts discord-proposal.auth.spec.ts dynamic-fields.spec.ts enroll-states.auth.spec.ts enrollment-banner.auth.spec.ts event-description.spec.ts event-details.spec.ts event-details.webkit.spec.ts event-filters.spec.ts event-hero.spec.ts event-location-crumbs.spec.ts event-multiselect.spec.ts event-multiselect.webkit.spec.ts event-propose-entry.spec.ts event-schedule-folding.spec.ts event-schedule-rail.spec.ts event-schedule-views.spec.ts event-schedule-views.webkit.spec.ts event-slot-headers.spec.ts event-time.spec.ts feed-cards.spec.ts footer-license.spec.ts host-enrollment.auth.spec.ts landing.spec.ts link-preview.spec.ts markdown-sanitising.spec.ts page-title.spec.ts panel-crud.spec.ts panel-tracks.spec.ts panel-tracks.webkit.spec.ts panel.spec.ts party-companion.auth.spec.ts party-enrollment.auth.spec.ts party-refusals.auth.spec.ts promotion.auth.spec.ts proposal-accept.spec.ts proposal-bulk-review.spec.ts proposal-cards.spec.ts proposal-delete-restore.spec.ts proposal-duration.spec.ts proposal-form-layout.spec.ts proposal-orphan-answers.spec.ts proposal-status-badge.spec.ts proposal-status-filter.spec.ts propose-reuse.auth.spec.ts public-host-name.spec.ts resign-after-close.auth.spec.ts seat-label.spec.ts session-bookmark-signed-out.auth.spec.ts session-modal-cover.spec.ts session-tags-cloud.spec.ts signup-age.auth.spec.ts slot-availability.spec.ts sphere-logo.spec.ts theme-color.spec.ts uncategorized-proposal.spec.ts unlisted-events.spec.ts waiting-list.auth.spec.ts worst-case.spec.ts write-in-fields.spec.ts, finished 2026-12-07T01:18:11.543Z, projects chromium + chromium-auth, 470s, Playwright exit 1

| Spec file | In slice | New (rat-stack) | Baseline (Django) |
| --- | --- | --- | --- |
| about.spec.ts | Shell, feed, static pages | 3 / 0 / 0 | 3 / 0 / 0 |
| anonymous-enrollment.spec.ts | Enrollment | 1 / 1 / 0 | 2 / 0 / 0 |
| anonymous-proposal.spec.ts | Proposal wizard | 2 / 0 / 0 | 2 / 0 / 0 |
| avatar-fallback.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| avatar-upload.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| board.auth.spec.ts | no (Encounters and boards) | not run | not run |
| capacity-promotion.auth.spec.ts | Enrollment | 1 / 0 / 0 | 1 / 0 / 0 |
| combobox-state.webkit.spec.ts | no (Design system and chrome) | not run | not run |
| command-menu.auth.spec.ts | no (Design system and chrome) | not run | not run |
| command-menu.spec.ts | no (Design system and chrome) | not run | not run |
| confirmations.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| consent-banner.spec.ts | no (Design system and chrome) | not run | not run |
| content-pages.spec.ts | Shell, feed, static pages | 4 / 0 / 0 | 4 / 0 / 0 |
| cover-designer.auth.spec.ts | no (Event administration) | not run | not run |
| cover-designer.spec.ts | no (Event administration) | not run | not run |
| cover-images.spec.ts | Panel core | 7 / 1 / 2 | 10 / 0 / 0 |
| csp-violations.auth.spec.ts | no (Safety and staff) | not run | not run |
| csp-violations.spec.ts | no (Safety and staff) | not run | not run |
| dashboard.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| design.spec.ts | no (Design system and chrome) | not run | not run |
| discord-proposal.auth.spec.ts | Proposal wizard | 2 / 0 / 0 | 2 / 0 / 0 |
| dynamic-fields.spec.ts | Proposal wizard | 4 / 1 / 0 | 5 / 0 / 0 |
| encounter-rsvp.auth.spec.ts | no (Encounters and boards) | not run | not run |
| enroll-states.auth.spec.ts | Enrollment | 3 / 1 / 2 | 6 / 0 / 0 |
| enrollment-banner.auth.spec.ts | Enrollment | 1 / 0 / 0 | 1 / 0 / 0 |
| event-deletion.auth.spec.ts | no (Event administration) | not run | not run |
| event-description.spec.ts | Event page | 1 / 0 / 0 | 1 / 0 / 0 |
| event-details.spec.ts | Event page | 11 / 4 / 0 | 15 / 0 / 0 |
| event-details.webkit.spec.ts | Event page | 3 / 1 / 0 | 4 / 0 / 0 |
| event-filters.spec.ts | Event page | 50 / 0 / 0 | 50 / 0 / 0 |
| event-hero.spec.ts | Event page | 12 / 0 / 0 | 12 / 0 / 0 |
| event-location-crumbs.spec.ts | Event page | 3 / 0 / 0 | 3 / 0 / 0 |
| event-maps.spec.ts | no (Timetable, venues, maps) | not run | not run |
| event-multiselect.spec.ts | Event page | 10 / 3 / 0 | 13 / 0 / 0 |
| event-multiselect.webkit.spec.ts | Event page | 1 / 1 / 0 | 2 / 0 / 0 |
| event-propose-entry.spec.ts | Event page | 2 / 0 / 0 | 2 / 0 / 0 |
| event-schedule-folding.spec.ts | Event page | 11 / 0 / 0 | 11 / 0 / 0 |
| event-schedule-rail.spec.ts | Event page | 4 / 0 / 0 | 4 / 0 / 0 |
| event-schedule-views.spec.ts | Event page | 35 / 0 / 0 | 35 / 0 / 0 |
| event-schedule-views.webkit.spec.ts | Event page | 1 / 0 / 0 | 1 / 0 / 0 |
| event-slot-headers.spec.ts | Event page | 2 / 0 / 0 | 2 / 0 / 0 |
| event-time.spec.ts | Event page | 4 / 0 / 0 | 4 / 0 / 0 |
| facilitator-guild.spec.ts | no (Guilds and facilitators) | not run | not run |
| facilitator-merge-target.spec.ts | no (Guilds and facilitators) | not run | not run |
| facilitator-merge.spec.ts | no (Guilds and facilitators) | not run | not run |
| feed-cards.spec.ts | Shell, feed, static pages | 5 / 0 / 0 | 5 / 0 / 0 |
| footer-license.spec.ts | Shell, feed, static pages | 2 / 0 / 0 | 2 / 0 / 0 |
| guild-roster.spec.ts | no (Guilds and facilitators) | not run | not run |
| guilds.spec.ts | no (Guilds and facilitators) | not run | not run |
| host-enrollment.auth.spec.ts | Enrollment | 1 / 1 / 0 | 2 / 0 / 0 |
| konwencik-export.spec.ts | no (Timetable, venues, maps) | not run | not run |
| landing-print-transition.spec.ts | no (Design system and chrome) | not run | not run |
| landing.spec.ts | Shell, feed, static pages | 16 / 0 / 0 | 16 / 0 / 0 |
| language-switch.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| link-preview.spec.ts | Event page | 3 / 0 / 0 | 3 / 0 / 0 |
| markdown-editor.auth.spec.ts | no (Encounters and boards) | not run | not run |
| markdown-sanitising.spec.ts | Event page | 1 / 0 / 0 | 1 / 0 / 0 |
| mcp-oauth.spec.ts | no (Event administration) | not run | not run |
| mcp-token.spec.ts | no (Event administration) | not run | not run |
| modal-surfaces.auth.spec.ts | no (Safety and staff) | not run | not run |
| modal-transition-abort.spec.ts | no (Safety and staff) | not run | not run |
| nav-progress.spec.ts | no (Event administration) | not run | not run |
| navbar-panel-link.spec.ts | no (Event administration) | not run | not run |
| notice-board.auth.spec.ts | no (Encounters and boards) | not run | not run |
| notifications.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| organize-choice.spec.ts | no (Event administration) | not run | not run |
| page-title.spec.ts | Shell, feed, static pages | 1 / 1 / 0 | 2 / 0 / 0 |
| panel-crud.spec.ts | Panel core | 11 / 0 / 0 | 11 / 0 / 0 |
| panel-discounts.spec.ts | no (Tickets and discounts) | not run | not run |
| panel-enrollment-window.spec.ts | no (Event administration) | not run | not run |
| panel-event-create.spec.ts | no (Event administration) | not run | not run |
| panel-event-create.webkit.spec.ts | no (Event administration) | not run | not run |
| panel-event-visibility.spec.ts | no (Event administration) | not run | not run |
| panel-export.spec.ts | no (Event administration) | not run | not run |
| panel-programme-space-order.spec.ts | no (Timetable, venues, maps) | not run | not run |
| panel-space-tree.spec.ts | no (Timetable, venues, maps) | not run | not run |
| panel-tickets.spec.ts | no (Tickets and discounts) | not run | not run |
| panel-tracks.spec.ts | Panel core | 1 / 0 / 0 | 1 / 0 / 0 |
| panel-tracks.webkit.spec.ts | Panel core | 0 / 1 / 0 | 1 / 0 / 0 |
| panel-venue-menu.webkit.spec.ts | no (Timetable, venues, maps) | not run | not run |
| panel.spec.ts | Panel core | 13 / 1 / 43 | 57 / 0 / 0 |
| parley-actions.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-blocks.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-conversations.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-history.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-lifecycle.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-mention-emails.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-mentions.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-moderation.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-phone.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-reactions.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-rooms.auth.spec.ts | no (Parley chat) | not run | not run |
| parley-thread.auth.spec.ts | no (Parley chat) | not run | not run |
| parley.auth.spec.ts | no (Parley chat) | not run | not run |
| party-companion.auth.spec.ts | Enrollment | 0 / 1 / 0 | 1 / 0 / 0 |
| party-enrollment.auth.spec.ts | Enrollment | 2 / 0 / 0 | 2 / 0 / 0 |
| party-refusals.auth.spec.ts | Enrollment | 0 / 1 / 0 | 1 / 0 / 0 |
| print-flow.spec.ts | no (Design system and chrome) | not run | not run |
| print-page.spec.ts | no (Design system and chrome) | not run | not run |
| privacy-revocation.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| profile-edit.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| profile-sheet.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| profile-verification.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| profile.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| promotion.auth.spec.ts | Enrollment | 1 / 0 / 0 | 1 / 0 / 0 |
| proposal-accept.spec.ts | Panel core | 5 / 1 / 0 | 6 / 0 / 0 |
| proposal-bulk-review.spec.ts | Panel core | 0 / 1 / 1 | 2 / 0 / 0 |
| proposal-cards.spec.ts | Panel core | 6 / 0 / 0 | 6 / 0 / 0 |
| proposal-delete-restore.spec.ts | Panel core | 2 / 0 / 0 | 2 / 0 / 0 |
| proposal-duration.spec.ts | Proposal wizard | 1 / 1 / 0 | 2 / 0 / 0 |
| proposal-form-layout.spec.ts | Proposal wizard | 2 / 0 / 0 | 2 / 0 / 0 |
| proposal-orphan-answers.spec.ts | Panel core | 0 / 1 / 0 | 1 / 0 / 0 |
| proposal-status-badge.spec.ts | Event page | 1 / 1 / 0 | 2 / 0 / 0 |
| proposal-status-filter.spec.ts | Panel core | 6 / 0 / 0 | 6 / 0 / 0 |
| propose-reuse.auth.spec.ts | Proposal wizard | 4 / 1 / 0 | 5 / 0 / 0 |
| public-host-name.spec.ts | Event page | 1 / 0 / 0 | 1 / 0 / 0 |
| replay-masking.auth.spec.ts | no (Safety and staff) | not run | not run |
| report-content.spec.ts | no (Safety and staff) | not run | not run |
| resign-after-close.auth.spec.ts | Enrollment | 4 / 0 / 0 | 4 / 0 / 0 |
| seat-label.spec.ts | Event page | 5 / 0 / 0 | 5 / 0 / 0 |
| session-bookmark-signed-out.auth.spec.ts | Enrollment | 1 / 0 / 0 | 1 / 0 / 0 |
| session-edit.auth.spec.ts | no (Safety and staff) | not run | not run |
| session-modal-cover.spec.ts | Event page | 12 / 0 / 0 | 12 / 0 / 0 |
| session-tags-cloud.spec.ts | Event page | 0 / 3 / 0 | 3 / 0 / 0 |
| session-tags-cloud.webkit.spec.ts | no (Design system and chrome) | not run | not run |
| signup-age.auth.spec.ts | Enrollment | 0 / 6 / 0 | 2 / 4 / 0 |
| slot-availability.spec.ts | Proposal wizard | 3 / 0 / 0 | 3 / 0 / 0 |
| sound.spec.ts | no (Design system and chrome) | not run | not run |
| sphere-invitations.auth.spec.ts | no (Event administration) | not run | not run |
| sphere-logo.spec.ts | Shell, feed, static pages | 3 / 0 / 0 | 3 / 0 / 0 |
| staff-cases.auth.spec.ts | no (Safety and staff) | not run | not run |
| staging-inbox.auth.spec.ts | no (Event administration) | not run | not run |
| subscriptions.auth.spec.ts | no (Profile, dashboard, notifications) | not run | not run |
| theme-color.spec.ts | Shell, feed, static pages | 2 / 0 / 0 | 2 / 0 / 0 |
| ticket-guest.spec.ts | no (Tickets and discounts) | not run | not run |
| ticket-sales.auth.spec.ts | no (Tickets and discounts) | not run | not run |
| timetable-conflict-count.spec.ts | no (Timetable, venues, maps) | not run | not run |
| timetable-problems.spec.ts | no (Timetable, venues, maps) | not run | not run |
| timetable-publish.spec.ts | no (Timetable, venues, maps) | not run | not run |
| timetable-room-overlap.spec.ts | no (Timetable, venues, maps) | not run | not run |
| timetable.spec.ts | no (Timetable, venues, maps) | not run | not run |
| tool-page.spec.ts | no (Event administration) | not run | not run |
| uncategorized-proposal.spec.ts | Proposal wizard | 2 / 0 / 0 | 2 / 0 / 0 |
| unlisted-events.spec.ts | Shell, feed, static pages | 6 / 1 / 0 | 7 / 0 / 0 |
| viewport-shell.webkit.spec.ts | no (Design system and chrome) | not run | not run |
| waiting-list.auth.spec.ts | Enrollment | 6 / 1 / 0 | 7 / 0 / 0 |
| worst-case.spec.ts | Event page | 3 / 3 / 0 | 6 / 0 / 0 |
| write-in-fields.spec.ts | Proposal wizard | 7 / 1 / 0 | 8 / 0 / 0 |
| **slice total** (65 files) | | 317 / 40 / 48 | 401 / 4 / 0 |
| **suite total** (148 files) | | 317 / 40 / 48 | 401 / 4 / 0 |
