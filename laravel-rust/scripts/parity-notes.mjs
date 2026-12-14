// Verdicts for the PARITY.md rows the sources cannot settle alone (scripts/parity.mjs).
// `match` is a row's key exactly, or a pattern over it. A "ported" verdict names a `marker`
// that parity.mjs must find in src/; the others give the reason.
const ported = (section, match, marker, reason) => ({
  section,
  match,
  status: "ported",
  marker,
  reason,
});
const needless = (section, match, reason) => ({
  section,
  match,
  status: "not needed",
  reason,
});
// An admin row the maintainer endpoint covers: the marker is the tool's name in
// src/mcp/tools/mod.rs or the record table in src/mcp/tools/records.rs.
const tool = (match, name) => ported("admin", match, `"${name}"`, name);
const adminNeedless = (match, reason) => needless("admin", match, reason);
// A sweep's command: the job runner runs the sweep, or under `SCHEDULER_MODE=cron` an external
// cron runs the console command of the same name (src/console.rs).
const sweepCommand = (name) =>
  ported(
    "command",
    name,
    `${name} "${name}"`,
    "console command; the job runner's sweep unless SCHEDULER_MODE=cron",
  );

export const notes = [
  // Account deletion cascade
  needless(
    "cascade",
    /^cascade parley_conversation\.(party_id|encounter_id) -> (party|encounter)$/,
    "`DO_NOTHING` with no constraint: the owner's chat is synced after the delete instead",
  ),
  // Django admin
  tool("admin ContentNotice action decide_notices", "decide_notice"),
  tool("admin ParleyReport action decide_chat_reports", "decide_chat_report"),
  tool("admin ParleyReport action delete_reported_messages", "delete_reported_messages"),
  tool("admin Event list", "list_events"),
  tool("admin Event add", "create_event"),
  tool(
    /^admin Event change (name|slug|description|address|start_time|end_time|publication_time|visibility|proposal_start_time|proposal_end_time|allow_facilitator_session_edit|require_session_space|use_session_cover_placeholders|use_participants_label|auto_confirm_sessions|parley_enabled)$/,
    "update_event",
  ),
  tool(/^admin Event change (cover_image|logo)(_original_name)?$/, "set_event_image"),
  tool("admin Event action restore_events", "restore_event"),
  tool("admin Space list", "list_spaces"),
  tool("admin Space add", "create_space"),
  tool(/^admin Space change (name|capacity|description|location|parent)$/, "update_space"),
  tool("admin Session list", "list_sessions"),
  tool("admin Session add", "create_session"),
  tool("admin Session change facilitator_name", "update_session"),
  tool(/^admin AgendaItem (add|change (space|start_time|end_time))$/, "assign_session"),
  tool("admin Sphere list", "list_spheres"),
  tool(
    /^admin Sphere change (allow_facilitator_session_edit|require_session_space|parley_enabled|parley_organizers_enabled|parley_events_enabled|event_cover_buttons_at_bottom|visibility|encounters_policy)$/,
    "update_sphere_settings",
  ),
  tool(/^admin Sphere change logo(_original_name)?$/, "set_sphere_logo"),
  tool(/^admin Sphere inline SphereMembership\.(user|role|sphere)$/, "set_sphere_role"),
  tool("admin User change is_staff", "set_user_staff"),
  tool("admin User change is_superuser", "set_user_superuser"),
  tool("admin User change is_active", "set_user_active"),
  tool("admin User change age_band", "set_user_age_band"),
  tool("admin User delete", "delete_user"),
  tool("admin User action send_notification", "send_notification"),
  tool("admin User action send_statement_of_reasons", "send_statement_of_reasons"),
  tool("admin Facilitator list", "list_facilitators"),
  tool("admin Facilitator add", "find_or_create_facilitator"),
  tool("admin ProposalCategory list", "list_proposal_categories"),
  tool("admin ProposalCategory add", "create_proposal_category"),
  tool("admin ContentNotice list", "list_content_notices"),
  tool("admin ContentNotice delete", "delete_content_notice"),
  tool("admin ParleyReport list", "list_chat_reports"),
  tool("admin ParleyReport delete", "delete_chat_report"),
  tool("admin StatementOfReasons list", "list_statements_of_reasons"),
  tool("admin StatementOfReasons delete", "delete_statement_of_reasons"),
  tool("admin PayoutAccount list", "list_payout_accounts"),
  tool("admin PayoutAccount delete", "delete_payout_account"),
  tool("admin EnrollmentConfig list", "list_enrollment_configs"),
  tool("admin EnrollmentConfig add", "create_enrollment_config"),
  tool(
    /^admin EnrollmentConfig change (allow_anonymous_enrollment|banner_text|end_time|limit_to_end_time|max_waitlist_sessions|percentage_slots|restrict_to_configured_users|start_time)$/,
    "update_enrollment_config",
  ),
  tool("admin EnrollmentConfig delete", "delete_enrollment_config"),
  tool("admin UserEnrollmentConfig list", "list_user_enrollment_configs"),
  tool("admin UserEnrollmentConfig add", "create_user_enrollment_config"),
  tool(
    /^admin UserEnrollmentConfig change (allowed_slots|enrollment_config|fetched_from_api|last_check|user_email)$/,
    "update_user_enrollment_config",
  ),
  tool("admin UserEnrollmentConfig delete", "delete_user_enrollment_config"),
  tool("admin DomainEnrollmentConfig list", "list_domain_enrollment_configs"),
  tool("admin DomainEnrollmentConfig add", "create_domain_enrollment_config"),
  tool(
    /^admin DomainEnrollmentConfig change (allowed_slots_per_user|domain|enrollment_config)$/,
    "update_domain_enrollment_config",
  ),
  tool("admin DomainEnrollmentConfig delete", "delete_domain_enrollment_config"),
  tool("admin EventProposalSettings add", "update_proposal_settings"),
  tool(
    /^admin EventProposalSettings change (allow_anonymous_proposals|description)$/,
    "update_proposal_settings",
  ),
  tool("admin EventProposalSettings delete", "delete_proposal_settings"),
  tool("admin TagCategory list", "list_tag_categories"),
  tool("admin TagCategory add", "create_tag_category"),
  tool(/^admin TagCategory change (name|slug)$/, "update_tag_category"),
  tool("admin TagCategory delete", "delete_tag_category"),
  tool("admin Tag list", "list_tags"),
  tool("admin Tag add", "create_tag"),
  tool(/^admin Tag change (category|name|parent|slug)$/, "update_tag"),
  tool("admin Tag delete", "delete_tag"),
  tool("admin ExternalTool list", "list_external_tools"),
  tool("admin ExternalTool add", "create_external_tool"),
  tool(
    /^admin ExternalTool change (allowed_domains|is_active|name|slug|url)$/,
    "update_external_tool",
  ),
  tool("admin ExternalTool delete", "delete_external_tool"),
  tool("admin SpherePlan list", "list_sphere_plans"),
  tool("admin SpherePlan add", "create_sphere_plan"),
  tool(
    /^admin SpherePlan change (paid_until|source|stripe_customer_id|stripe_subscription_id|technical_partner|ticket_fee_bps|yearly_price)$/,
    "update_sphere_plan",
  ),
  tool("admin SpherePlan delete", "delete_sphere_plan"),
  tool("admin TicketType list", "list_ticket_types"),
  tool("admin TicketType add", "create_ticket_type"),
  tool(
    /^admin TicketType change (description|is_archived|name|price|quantity|sales_end|sales_start)$/,
    "update_ticket_type",
  ),
  tool("admin TicketOrder list", "list_ticket_orders"),
  tool(
    /^admin TicketOrder change (claim_mailed_at|guest_client|reference)$/,
    "update_ticket_order",
  ),
  tool("admin TicketOrder delete", "delete_ticket_order"),
  tool("admin Encounter list", "list_encounters"),
  tool("admin Encounter add", "create_encounter"),
  tool(
    /^admin Encounter change (creator|description|end_time|game|is_public|max_participants|place|share_code|start_time|title)$/,
    "update_encounter",
  ),
  tool("admin Encounter delete", "delete_encounter"),
  tool("admin EncounterRSVP list", "list_encounter_rsvps"),
  tool("admin EncounterRSVP add", "create_encounter_rsvp"),
  tool(/^admin EncounterRSVP change (encounter|user)$/, "update_encounter_rsvp"),
  tool("admin EncounterRSVP delete", "delete_encounter_rsvp"),
  tool("admin Site list", "list_sites"),
  tool("admin Site add", "create_site"),
  tool(/^admin Site change (domain|name)$/, "update_site"),
  tool(/^admin Sphere change (name|site)$/, "update_sphere"),
  tool(
    /^admin ProposalCategory change (asks_availability|description|end_time|max_participants_limit|min_participants_limit|name|promotion_mode|slug|start_time)$/,
    "update_proposal_category",
  ),
  tool(
    /^admin Facilitator change (display_name|internal_comment|is_collective|organizer|slug)$/,
    "update_facilitator",
  ),
  tool("admin User list", "find_users"),
  tool(
    /^admin User change (avatar_source|avatar_url|claim_token|discord_username|email|email_verification_sent_at|email_verified|language|manager|name|pending_email|slug|uploaded_avatar|user_type|username)$/,
    "update_user",
  ),
  tool("admin AgendaItem list", "list_agenda_items"),
  tool("admin AgendaItem change session", "update_agenda_item"),
  tool("admin AgendaItem delete", "delete_agenda_item"),
  tool("admin Encounter change sphere", "update_encounter"),
  tool("admin SpherePlan change sphere", "update_sphere_plan"),
  tool("admin Event change sphere", "move_event"),
  tool("admin EnrollmentConfig change event", "move_enrollment_config"),
  tool("admin EventProposalSettings list", "list_proposal_settings"),
  tool("admin EventProposalSettings change event", "move_proposal_settings"),
  tool(
    /^admin Facilitator change (accreditation_type|deleted_at|event|guild|ident|user)$/,
    "update_facilitator",
  ),
  tool("admin PayoutAccount add", "create_payout_account"),
  tool("admin PayoutAccount change sphere", "update_payout_account"),
  tool(
    /^admin ProposalCategory change (durations|event|offer_claim_window)$/,
    "update_proposal_category",
  ),
  tool(
    /^admin Session change (acceptance_mailed_at|category|contact_email|contact_language|deleted_at|description|duration|event|facilitators|ident|min_age|participants_limit|presenter|schedule_confirmed|slug|status|time_slots|title|tracks)$/,
    "admin_update_session",
  ),
  tool(/^admin Space change (event|order|programme_order|slug)$/, "admin_update_space"),
  tool(/^admin TicketType change (currency|event|order)$/, "admin_update_ticket_type"),
  adminNeedless(
    /^admin Group /,
    "Django's permission groups: nothing outside Django's admin reads them, and the MCP tiers stand on superuser and sphere roles",
  ),
  adminNeedless(
    /^admin User change (groups|user_permissions)$/,
    "Django's admin permissions: nothing outside Django's admin reads them",
  ),
  adminNeedless(
    "admin User change password",
    "sign-in goes through Auth0; no account has a usable password",
  ),
  adminNeedless(
    /^admin User change (last_login|date_joined)$/,
    "written by signing in and signing up, never by staff",
  ),
  adminNeedless(
    /^admin Event change (printables_last_printed_at|printables_reminder_sent_at|subscribers_announced_at)$/,
    "bookkeeping the print reminder and the announcement jobs write",
  ),
  // URL patterns
  needless(
    "url",
    /^[A-Z]+ \/admin(\/|$)/,
    "Django admin: not ported, admin work goes through the MCP tools",
  ),
  needless("url", /^GET \/(dev\/emails|design)$/, "debug-only"),
  ported(
    "url",
    /^POST \/panel\/event\/\{\}\/proposals\/\{\}\/do\/(accept|hold|pending|reject)$/,
    '"/panel/event/{slug}/proposals/{proposal}/do/{action}"',
    "one route with the action as a parameter",
  ),
  ported(
    "url",
    /^GET \/page\/\/?(privacy-policy|terms-of-service)$/,
    '"/page/{slug}/"',
    "the legacy `/page/<slug>/` route redirects every slug Django names",
  ),
  ported("url", /^GET \/(events|timeline)$/, '"/events/"', "legacy redirect"),
  ported("url", "GET /encounters", '"/encounters/"', "legacy redirect"),
  ported("url", "GET /chronology/{*}", '"/chronology/{*rest}"', "legacy redirect"),
  ported("url", "POST /notifications/do/mark-read", '"/notifications/do/mark-read"'),
  ported("url", "GET /event/{}/calendar.ics", '"/event/{slug}/calendar.ics"'),
  ported("url", "GET /panel/event/{}/errata", '"/panel/event/{slug}/errata/"'),
  ported(
    "url",
    /^POST \/panel\/event\/\{\}\/errata\/do\/(acknowledge|important)$/,
    '"/panel/event/{slug}/errata/do/{action}"',
    "one route with the action as a parameter",
  ),
  ported(
    "url",
    "GET /panel/event/{}/proposals/{}/history",
    '"/panel/event/{slug}/proposals/{proposal}/history/"',
  ),
  ported(
    "url",
    "GET /panel/event/{}/facilitators/{}/history",
    '"/panel/event/{slug}/facilitators/{facilitator}/history/"',
  ),
  ported(
    "url",
    "POST /panel/event/{}/facilitators/{}/do/mark-guest",
    '"/panel/event/{slug}/facilitators/{facilitator}/do/mark-guest"',
  ),
  ported("url", "GET /board/mine", '"/board/mine/"'),
  ported(
    "url",
    "POST /multiverse/panel/guilds/{}/facilitators/{}/do/remove",
    '"/multiverse/panel/guilds/{pk}/facilitators/{facilitator}/do/remove/"',
  ),
  ported("url", /^(GET|POST) \/crowd\/claim\/\{\}$/, '"/crowd/claim/{token}/"'),
  ported(
    "url",
    "POST /crowd/profile/companions/{}/do/claim-link",
    '"/crowd/profile/companions/{slug}/do/claim-link"',
  ),
  ported(
    "url",
    "POST /crowd/profile/companions/{}/do/delete",
    '"/crowd/profile/companions/{slug}/do/delete"',
  ),
  needless(
    "url",
    "GET /crowd/profile/companions/{}/do/delete",
    "Django's generic delete view answers GET with a `_confirm_delete` template that does not exist; the companions page confirms in a dialog and posts",
  ),
  needless(
    "url",
    "GET /crowd/profile/companions/{}/do/update",
    "Django's generic form view answers GET with the form again; the companions page holds the form, and nothing links the GET",
  ),
  ported(
    "url",
    /^GET \/(dashboard|parley\/mentions)\/unsubscribe\/\{\}\/do\/unsubscribe$/,
    '"/dashboard/unsubscribe/{token}/do/unsubscribe"',
    "the GET sends the reader to the unsubscribe page",
  ),
  needless(
    "url",
    /^GET \/(event\/\{\}\/session\/\{\}|notifications\/\{\})\/parts\/modal$/,
    "an htmx partial; the React page renders the dialog from the page props",
  ),
  needless(
    "url",
    /^GET \/panel\/event\/\{\}\/(proposals\/(\{\}\/edit|create)\/fields)$/,
    "an htmx partial; the React form switches its fields on the client",
  ),
  needless(
    "url",
    /^GET \/panel\/event\/\{\}\/timetable\/parts\/(browse-pane|facilitator-options)$/,
    "an htmx partial; the React timetable filters the panes it already holds",
  ),
  needless(
    "url",
    "GET /panel/parts/icon-preview",
    "an htmx partial; the React icon picker previews on the client",
  ),
  needless(
    "url",
    /^GET \/panel\/event\/\{\}\/(print|timetable\/print\/(timetable|door-cards))$/,
    "legacy print links Django redirects to `/event/<slug>/print/`; no page links them",
  ),
  needless("url", "GET /brand", "a static brand sheet for the team, not linked from the app"),
  needless(
    "url",
    /^ANY \/(auth-error|crowd\/login-required)$/,
    "Rust's Auth0 flow answers its failures on the page that asked (src/auth0.rs); nothing redirects here",
  ),
  needless(
    "url",
    "ANY /landing",
    "the root sphere's `/` is the landing page for visitors (home in src/routes/web.rs)",
  ),
  ported(
    "url",
    /^(GET|POST) \/panel\/event\/\{\}\/settings\/display$/,
    '"/panel/event/{slug}/settings/display/"',
  ),
  ported("url", "GET /panel/event/{}/proposals/log", '"/panel/event/{slug}/proposals/log/"'),
  ported(
    "url",
    "POST /panel/event/{}/proposals/log/{}/revert",
    '"/panel/event/{slug}/proposals/log/{pk}/revert/"',
  ),
  ported(
    "url",
    "POST /panel/event/{}/proposals/{}/do/set-facilitators",
    '"/panel/event/{slug}/proposals/{proposal}/do/set-facilitators"',
  ),

  // Scheduled and after-commit work
  ported("job", "workflow _expire_offer_workflow", "ExpireOffer {"),
  ported("job", "workflow _fanout_announcement_workflow", "AnnouncementFanout {"),
  ported("job", "workflow _parley_membership_workflow", "ParleyMembership {"),
  ported("job", "workflow _parley_revocation_workflow", "ParleyRevocation {"),
  ported("job", "workflow _staff_thread_workflow", "StaffThreadPost {"),
  ported(
    "job",
    /^on_commit src\/ludamus\/inits\/(dbos_scheduler|parley)\.py:(post)$/,
    "StaffThreadPost {",
    "a job enqueued in the write's transaction runs after it commits",
  ),
  ported(
    "job",
    /^on_commit src\/ludamus\/inits\/(dbos_scheduler|parley)\.py:(schedule|deliver)$/,
    "ParleyMembership {",
    "a job enqueued in the write's transaction runs after it commits",
  ),
  ported(
    "job",
    "on_commit src/ludamus/inits/dbos_scheduler.py:schedule_fanout",
    "AnnouncementFanout {",
  ),
  ported(
    "job",
    /^on_commit src\/ludamus\/links\/db\/django\/(encounter_invites|moderation_mail|notifications|tickets)\.py:/,
    "Job::Mail(",
    "the mail is a job enqueued in the write's transaction",
  ),
  ported(
    "job",
    "on_commit src/ludamus/links/db/django/repositories/storage.py:delete_stored_file_on_commit",
    "pub async fn delete(stored: &str)",
    "a replaced upload's old file is removed once the write commits",
  ),
  needless(
    "job",
    /vite_tags\.py:request_started/,
    "Django template asset bookkeeping; Vite assets are served by the Rust build",
  ),
  ported("job", /analytics\/apps\.py:got_request_exception/, "FaultReport {"),

  // Mails
  ported("mail", "mail src/ludamus/links/db/django/encounter_invites.py:_message", "text/calendar"),
  ported("mail", /^mail src\/ludamus\/links\/db\/django\/moderation_mail\.py:/, "Job::Mail(job)"),
  ported(
    "mail",
    /^mail src\/ludamus\/links\/db\/django\/notifications\.py:(_deliver|deliver)$/,
    "INSERT INTO notification (kind",
    "the bell rows of the kinds above, each with its mail",
  ),
  ported(
    "mail",
    "mail src/ludamus/links/db/django/notifications.py:notify_anonymous_proposal_accepted",
    "acceptance_mailed_at = {now}",
  ),
  ported(
    "mail",
    "mail src/ludamus/links/db/django/parley_mention_mail.py:send",
    "fn mention_mail(",
  ),
  ported(
    "mail",
    "mail src/ludamus/links/db/django/tickets.py:send_claim_confirmation",
    "struct ClaimMail",
  ),
  ported("mail", "mail src/ludamus/links/db/django/tickets.py:send_order_link", "send_order_link"),

  // Management commands
  sweepCommand("announce_published_events"),
  sweepCommand("close_stale_listings"),
  sweepCommand("expire_offers"),
  sweepCommand("fanout_announcements"),
  sweepCommand("forget_case_mail"),
  sweepCommand("forget_parley_report_copies"),
  sweepCommand("purge_encounter_invitees"),
  sweepCommand("send_printables_reminders"),
  sweepCommand("send_verification_reminders"),
  needless(
    "command",
    "downloadvendor",
    "fetches Django's vendored static files; the Rust build bundles its own",
  ),
  sweepCommand("export_konwencik"),
  ported(
    "command",
    "import_tags",
    '#[command("import_tags")]',
    "console command (src/console.rs, src/tag_import.rs)",
  ),
  ported(
    "command",
    "monthly_active_recipients",
    '#[command("monthly_active_recipients")]',
    "console command (src/console.rs)",
  ),
  needless(
    "command",
    /^open_parley_(encounter|party)_chats$/,
    "one-off backfills of chats for rows made before chats existed; Rust opens a chat with each party and encounter it creates",
  ),

  // Service methods
  ported(
    "service",
    /^parley_conversations\.(add_members|create_group|list_for|start_direct)$/,
    "parley_api::start_direct",
    "the parley conversation views (`_guarded` wraps them, so the resolver shows no name)",
  ),
  ported(
    "service",
    "notification_subscriptions.subscribe_sphere_visit",
    "VALUES (FALSE, 'visit',",
    "Django's middleware: a signed-in visit subscribes the person to the sphere",
  ),
  ported(
    "service",
    "notifications.get_navbar",
    "WHERE recipient_id = {user_id} AND read_at IS NULL",
    "the navbar's bell, in every page's shell",
  ),
  ported(
    "service",
    "parties.counts",
    "Django's `profile_summary` tag",
    "the profile sidebar's party and companion counts",
  ),

  // Outbound integrations
  ported(
    "outbound",
    "outbound edges/settings.py",
    'const PUBLIC_HOST: &str = "https://storage.googleapis.com"',
    "media on Google Cloud Storage (`GS_*`)",
  ),
  needless(
    "outbound",
    "outbound gates/cli/django/management/commands/downloadvendor.py",
    "fetches Django's vendored static files at build time; the Rust build bundles its own",
  ),
  ported(
    "outbound",
    "outbound gates/web/django/user/auth0_client.py",
    "The token endpoint refused the code",
    "Auth0 sign-in: the code exchange and the ID token check",
  ),
  needless(
    "outbound",
    "outbound inits/dbos_scheduler.py",
    "reads `requests.HTTPError` to tell a retryable job failure; Rust's jobs retry in `src/jobs.rs`",
  ),
  ported(
    "outbound",
    "outbound links/analytics/log_shipping.py",
    '"{}/i/v1/logs"',
    "wide events and INFO+ records to PostHog Logs over OTLP/HTTP, tail-sampled (src/log_shipping.rs)",
  ),
  ported(
    "outbound",
    "outbound links/analytics/reporting.py",
    "posthog-python's `$exception_list`",
    "a failed request's error reported to PostHog",
  ),
  ported(
    "outbound",
    "outbound links/client_metadata.py",
    "async fn fetch_document(client_id: &str)",
    "the MCP OAuth client's metadata document",
  ),
  ported(
    "outbound",
    /^outbound links\/google_(auth|forms|sheets)\.py$/,
    'const TOKEN_URI: &str = "https://oauth2.googleapis.com/token"',
    "Google's token exchange and the Docs, Forms and Sheets calls",
  ),
  ported(
    "outbound",
    "outbound links/parley_worker.py",
    "{}/conversations/messages",
    "the chat Worker's revocations, conversations and messages",
  ),
  ported(
    "outbound",
    "outbound links/payment_api/stripe.py",
    'const API: &str = "https://api.stripe.com/v1"',
    "Stripe Connect accounts and onboarding, Checkout and its expiry, refunds, the billing portal and subscription reads",
  ),
  ported(
    "outbound",
    "outbound links/retry.py",
    "RETRY_PAUSES_MILLISECONDS",
    "the shop's retry on 500, 502, 503, 504 and dropped connections",
  ),
  ported(
    "outbound",
    "outbound links/sklep_kapitularz.py",
    "membership_count",
    "Sklep Kapitularz: a member's passes by email",
  ),
];

export const accepted = [
  "A request body over 5 MiB (`DATA_UPLOAD_MAX_MEMORY_SIZE`): Django answers 400, Rust 413 Content Too Large.",
  "Uploads: Django refuses more than 100 files in one request (`DATA_UPLOAD_MAX_NUMBER_FILES`, its default); Rust sets no file-count limit.",
  "`CSRF_TRUSTED_ORIGINS`: Django in production trusts the https origin of each allowed host (and its subdomains for a dotted one); Rust builds no such list.",
  "`X-Forwarded-Port`: Django in production (`USE_X_FORWARDED_PORT`) takes the port from the proxy's header; Rust ignores the header.",
];
