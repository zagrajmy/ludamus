# Record of processing activities (Art. 30(1) GDPR)

Last reviewed: 2026-12-02. Review when a new processor, data field or purpose
is added.

This is the record kept by the service administrator as controller. The
Art. 30(5) exemption for organisations with fewer than 250 people does not
apply. The processing is regular, not occasional. It also covers children's
data, and reports of illegal content can hold data about suspected offences.

Sources: the privacy policy (`src/ludamus/content/privacy-policy.md`, English
translation `privacy-policy.en.md`), `docs/analytics.md`, `docs/DEPLOYMENT.md`,
`docs/agents/moderation.md`, `src/ludamus/edges/settings.py`,
`src/ludamus/links/db/django/models.py`, `src/ludamus/inits/sweeps.py` and
`workers/parley`. Section numbers like "policy 3.1" point at the privacy
policy.

## Controller

| Item | Value |
| --- | --- |
| Controller | Radosław Ganczarek, service administrator of Zagrajmy (policy 1.1) |
| Contact | <support@zagrajmy.net>, subject "GDPR - [short description]" (policy 14) |
| Postal address | to fill in |
| Representative (Art. 27) | Not needed if the controller is established in the EU. To fill in otherwise |
| Joint controllers | None. Event organizers are separate controllers of the data they collect for their events (policy 1.2) |
| Data protection officer | No DPO appointed. Our reading is that Art. 37(1) does not require one: the core activity is not large-scale systematic monitoring and not large-scale special-category data. The controller can be reached at <support@zagrajmy.net> |
| Supervisory authority | Urząd Ochrony Danych Osobowych (UODO), ul. Stawki 2, 00-193 Warszawa |

## Processing activities

"Database" means the production PostgreSQL database. Table names are the
`db_table` values in `models.py`. "Cache" means the `cache_table` database
cache used in production.

### 1. Accounts and event sign-ups (policy 3.1)

| Item | Entry |
| --- | --- |
| Purpose | Register users, run accounts, sign people up for events, run parties and saved programme items, keep the organizer panel history and soft-deleted entries. |
| Legal basis | Art. 6(1)(b): contract (Terms of Service). Programme history and deleted entries: see Known gaps. |
| Data subjects | Users aged 13+. Children under 13 added by a guardian as dependants. Facilitators. Organizers who edit programmes. |
| Personal data | Display name, email, verification state, Auth0 id, avatar URL or uploaded picture, Gravatar choice, Discord username, dependants' display names, declared age range, language. Sign-ups, waiting list places, parties, saved items, sphere and guild membership. Facilitator name, accreditation, group. User and event bans with reason. Change history (who changed what) and import logs. |
| Recipients | OVH (hosting), Cloudflare (traffic), Auth0/Okta (login), Google Cloud Storage (uploaded files). Gravatar loads in the viewer's browser if chosen. Other users see names and sign-ups. Organizers see participant lists. The public sees the programme with facilitator names. |
| Transfers outside the EEA | Auth0/Okta (USA), Cloudflare (USA), Google, Automattic/Gravatar (USA). Safeguard: see Processors. |
| Retention | Account and activity: until the account is deleted. Change history and import logs: event end + 12 months (promised, not enforced). Soft-deleted entries: 12 months (promised, not enforced). Login session: 30 days. |
| Where it lives | Database: `user`, `session_participant`, `party`, `party_membership`, `session_bookmark`, `sphere_managers`, `guild_membership`, `facilitator`, `event_ban`, `shadowban`, `schedule_change_log`, `content_change_log`, `facilitator_change_log`, `import_log_entry`, `django_session`. Auth0 tenant. Google Cloud Storage bucket (uploaded avatars and images). |

### 2. Essential service messages (policy 3.2)

| Item | Entry |
| --- | --- |
| Purpose | Sign-up confirmations and changes, account and security messages, email verification, administrative notices. |
| Legal basis | Art. 6(1)(f): legitimate interest in running accounts and sign-ups securely. |
| Data subjects | Users, including those aged 13–15. |
| Personal data | Email address, display name, sign-up details in the message. |
| Recipients | Outgoing email provider (to fill in), OVH. |
| Transfers outside the EEA | Depends on the email provider (to fill in). |
| Retention | In-app notifications: until the account is deleted. Sent mail at the provider: to fill in. |
| Where it lives | Database: `notification`, `notification_subscription`, `user.email_verification_sent_at`. Email provider logs. |

### 3. Keeping the service running and secure (policy 3.3)

| Item | Entry |
| --- | --- |
| Purpose | Keep the service stable and secure, block attacks, limit abuse. |
| Legal basis | Art. 6(1)(f): legitimate interest in a working, secure service. |
| Data subjects | Everyone who visits the site, logged in or not. |
| Personal data | IP address, browser and device data, cookies and session data, settings (for example the page template), server log lines, rate-limit counters. |
| Recipients | Cloudflare (all traffic, WAF, rate limits), OVH, PostHog (server log lines via PostHog Logs). |
| Transfers outside the EEA | Cloudflare (USA). |
| Retention | Technical logs up to 12 months (policy 6). Actual retention in Cloudflare, Coolify and PostHog Logs: to fill in. |
| Where it lives | Cloudflare edge and dashboard. Container logs on the OVH server (Coolify). PostHog Logs. Database: `django_session`, `cache_table`. |

### 4. Usage analytics (policy 3.4)

| Item | Entry |
| --- | --- |
| Purpose | See how people use the service and fix browser errors faster. |
| Legal basis | Art. 6(1)(a): consent. Only for logged-in users who declared 16+ and opted in. |
| Data subjects | Logged-in users aged 16+ who consented. |
| Personal data | Namespaced account id, usage events, session recordings with all form inputs masked, browser error reports, technical browser data. URL tokens are redacted before sending. |
| Recipients | PostHog. |
| Transfers outside the EEA | None planned. Data goes to PostHog EU servers (`eu.i.posthog.com`). |
| Retention | As set in the PostHog project. Exact period: to fill in. |
| Where it lives | PostHog project. Consent decision and PostHog data in browser `localStorage`. `ludamus.privacy` cookie. Database: `user.age_band`, `user.privacy_revision`. |

### 5. Server error reports (policy 3.5)

| Item | Entry |
| --- | --- |
| Purpose | Find and fix server failures. |
| Legal basis | Art. 6(1)(f): legitimate interest in a working service. Sent with or without analytics consent. |
| Data subjects | Users and visitors who hit a server error. |
| Personal data | Error text, stack trace, redacted page path, account id of the logged-in user. No person profile, no GeoIP. |
| Recipients | PostHog. |
| Transfers outside the EEA | None planned. PostHog EU servers. |
| Retention | As set in the PostHog project. Exact period: to fill in. |
| Where it lives | PostHog error tracking. |

### 6. Promotional event emails (policy 3.6)

| Item | Entry |
| --- | --- |
| Purpose | Tell subscribers about new events in a sphere they chose. |
| Legal basis | Art. 6(1)(a): consent. Only for logged-in users who declared 16+. |
| Data subjects | Subscribed users aged 16+. |
| Personal data | Email address, chosen sphere, subscription settings. |
| Recipients | Outgoing email provider (to fill in). |
| Transfers outside the EEA | Depends on the email provider (to fill in). |
| Retention | Until the user unsubscribes, changes to 13–15, or deletes the account. Unsubscribing deletes the row. |
| Where it lives | Database: `sphere_subscription`, `announcement`. Email provider. |

### 7. Chat (policy 3.7)

| Item | Entry |
| --- | --- |
| Purpose | Send, show and deliver messages in event, organizer, programme item, party, private and group chats. Mention emails. |
| Legal basis | Art. 6(1)(b): contract (Terms of Service). |
| Data subjects | Chat users, including party members aged 13–15. People mentioned or blocked. |
| Personal data | Message text and time, author name and picture at sending time, reactions, conversation members and names, conversation requests, read positions, mentions, blocks, mention mail settings. |
| Recipients | Cloudflare (stores and delivers chat), outgoing email provider (mention emails), other members of the conversation, sphere managers for sphere chats. |
| Transfers outside the EEA | Cloudflare. A chat server starts near its first participants, usually in Europe, not guaranteed. |
| Retention | Messages: 1 year after writing. Event chats and programme item conversations: 30 days after the event ends. The worker deletes both on schedule. |
| Where it lives | Cloudflare Durable Objects (SQLite storage) of the `ludamus-parley` Worker. Database: `parley_conversation`, `parley_conversation_member`, `parley_block`, `parley_mention_mail`. |

### 8. Chat moderation and reports (policy 3.8)

| Item | Entry |
| --- | --- |
| Purpose | Protect users from harassment and spam, handle message reports. |
| Legal basis | Art. 6(1)(f): legitimate interest in safe conversations. |
| Data subjects | Reporters, reported authors, muted users, moderators. |
| Personal data | Who reported whose message and why, a copy of the text and author name, removed messages with reason, mutes, recent send times for rate limits. |
| Recipients | Cloudflare, OVH, outgoing email provider (staff alerts to <staff@zagrajmy.net>). |
| Transfers outside the EEA | Cloudflare (USA). |
| Retention | Copied text and author name: 1 year after the message was written (`forget_parley_report_copies` sweep). The report record stays as a moderation record (3 years, see Known gaps). |
| Where it lives | Database: `parley_report`, `moderation_case`. Durable Objects: deleted flags, restrictions, rate events. |

### 9. Reports of illegal content under the DSA (policy 3.9)

| Item | Entry |
| --- | --- |
| Purpose | Receive notices, confirm receipt, decide, inform the reporter, send statements of reasons, handle appeals, report crimes to the police or Dyżurnet.pl. |
| Legal basis | Art. 6(1)(c): legal obligation under Art. 16, 17 and 18 of Regulation (EU) 2022/2065 (DSA). |
| Data subjects | Reporters (named or anonymous), people whose content or account a decision concerns, people writing to <staff@zagrajmy.net>, staff. |
| Personal data | Reporter name, email and account, reported URL, category, explanation, page language, case number, decision and reasons, statement of reasons, case emails (sender, subject, body, attachment names), case thread notes. SHA-256 hash of the reporter IP (IPv6 by /64) and of the email given. |
| Recipients | Outgoing email provider, Cloudflare (the `posta` mail Worker forwards staff@ mail to the app), OVH. Police and Dyżurnet.pl (NASK) when content suggests a crime (DSA Art. 18). |
| Transfers outside the EEA | Cloudflare (USA). Email provider: to fill in. |
| Retention | Notices, decisions and statements: 3 years from the decision. Case emails: 3 years (`forget_case_mail` sweep). Case thread messages: 3 years (Worker). IP hash: 1 hour. Email hash: 1 day. |
| Where it lives | Database: `content_notice`, `moderation_case`, `statement_of_reasons`, `case_email`, `parley_conversation` (kind `staff`), `cache_table`. Durable Objects (case thread). <staff@zagrajmy.net> mailbox. |

### 10. Account administration and rights requests (policy 7, 14)

| Item | Entry |
| --- | --- |
| Purpose | Answer requests for access, rectification, erasure, restriction, portability and objection. Pass requests about organizer data to the organizer. |
| Legal basis | Art. 6(1)(c): legal obligation under Art. 12–22 GDPR. |
| Data subjects | People who write to <support@zagrajmy.net>. |
| Personal data | Name, email, account identifiers, request content, our reply. |
| Recipients | Email provider for <support@zagrajmy.net>, event organizers when the request concerns their data. |
| Transfers outside the EEA | Depends on the mailbox provider (to fill in). |
| Retention | To fill in. The policy sets none. |
| Where it lives | <support@zagrajmy.net> mailbox. Inbound mail for zagrajmy.net is at OVH (`cloudflare/encounter-replies/README.md`). |

### 11. Account erasure by staff (policy 8)

| Item | Entry |
| --- | --- |
| Purpose | Delete an account and its linked data within 30 days of a request, or when staff learn the owner is under 13 (policy 11.1). |
| Legal basis | Art. 6(1)(c): legal obligation under Art. 17 GDPR. |
| Data subjects | Account owners and their dependants. |
| Personal data | The full account (activity 1) and everything that cascades from `user`. |
| Recipients | Chat Worker (Cloudflare), PostHog and Auth0 receive the order to delete the person. |
| Transfers outside the EEA | None new. |
| Retention | Deleted within 30 days of the request. Ticket orders keep the order with the buyer link cleared. Moderation records keep their own retention. |
| Where it lives | Staff page `/staff/erasure/` (`mills/erasure.py`). It deactivates the account, erases the person in the chat Worker, PostHog (person, events, recordings) and Auth0, and deletes the `user` row only when all three succeed. A failed service keeps the account deactivated for a retry. |

## Processors and other recipients

Transfer safeguard per provider: the policy (section 5) says "appropriate
safeguards under the GDPR". The exact mechanism (for example EU-US Data
Privacy Framework certification, or standard contractual clauses in the
provider's DPA) is to fill in for each one.

| Name | Role | Location | DPA status |
| --- | --- | --- | --- |
| OVH SAS | VPS hosting (Coolify, PostgreSQL, app), inbound mail for zagrajmy.net | France (data centre: to fill in) | check: signed / accepted in terms / missing |
| Cloudflare, Inc. | Proxy, WAF, DDoS, rate limits. Chat Worker and Durable Objects. Email Routing and Email Workers (`posta`, `encounter-replies`) | USA, global edge | check: signed / accepted in terms / missing |
| Auth0 / Okta | Login and identity | USA / EU (tenant region: to fill in) | check: signed / accepted in terms / missing |
| Outgoing email provider | Sends all app mail (SMTP over TLS) | to fill in | check: signed / accepted in terms / missing |
| Google Cloud (Cloud Storage) | Stores uploaded files | Bucket region: to fill in | check: signed / accepted in terms / missing |
| PostHog | Consented analytics, error tracking, server logs | EU (`eu.i.posthog.com`) | check: signed / accepted in terms / missing |

Recipients that are not our processors:

- Event organizers: separate controllers (policy 1.2).
- Google (Sheets, Forms) and the ticket shop: connected by organizers, on
  their instructions (policy 4.3).
- Automattic (Gravatar): the viewer's browser loads the avatar directly.
- Google and Facebook as login providers, through Auth0.
- Police and Dyżurnet.pl (NASK): public authorities, DSA Art. 18.

## Security measures seen in the code

- HTTPS only in production: `SECURE_SSL_REDIRECT`, HSTS for one year with
  subdomains and preload (`settings.py`).
- Cloudflare in front, TLS mode Full (strict). The origin accepts only
  Cloudflare IP ranges through a Traefik allow list (`DEPLOYMENT.md`).
- The web container binds to `127.0.0.1`. The database publishes no port in
  `docker/compose/prod.yaml`.
- Session and CSRF cookies are `Secure`, `HttpOnly` and `SameSite=Lax` in
  production. Login sessions last 30 days.
- Content Security Policy: `default-src 'none'`, scripts only from self with
  a nonce, `frame-ancestors 'none'`, `object-src 'none'`,
  `form-action 'self'`. Also `X-Frame-Options: DENY`, `nosniff`,
  `strict-origin-when-cross-origin` referrer policy and a Permissions-Policy
  that turns off camera, microphone, geolocation, payment, USB and display
  capture.
- Vendored JavaScript is pinned by SHA-384 hash.
- Import connection secrets are encrypted at rest with Fernet, under a key
  separate from `SECRET_KEY` (`links/encryption.py`, `Connection.secret`).
  Other personal data fields are not encrypted at field level.
- The app talks to the chat Worker with RS256-signed JWTs, scoped by
  audience (`links/encryption.py`, `workers/parley/src/auth.ts`). Production
  refuses the committed development key and development mention secret.
- Webhooks from the mail Workers are checked with an HMAC (`posta`) or a
  bearer secret (`encounter-replies`).
- Access checks: organizer panel access in `gates/web/django/access.py`. The
  staff inbox and Django admin are staff only.
- Tokens in URL paths are redacted before any path reaches PostHog
  (`links/analytics/redaction.py`). Server error reports build no person
  profile and skip GeoIP. Session recordings mask every input.
- Optional analytics runs only for logged-in 16+ users who consented. The
  `ludamus.privacy` cookie stops it in open tabs after logout or an age
  change.
- Report throttles store a SHA-256 hash of the IP (IPv6 by /64) and of the
  email, not the values. Guest ticket orders store an HMAC of the network.
- The client IP is read only through `get_client_ip`, from
  `CF-Connecting-IP`.
- Scheduled deletion that exists today: chat messages (Worker, 1 year and
  30 days after the event), report text copies (`forget_parley_report_copies`),
  case mail (`forget_case_mail`), stale encounter invitees
  (`purge_encounter_invitees`).

## Known gaps

- The policy promises that organizer panel change history and programme
  import logs are deleted 12 months after the event ends. No scheduled job
  does this today (`inits/sweeps.py`).
- The policy promises that entries deleted by organizers are kept for
  12 months and then deleted. Soft-deleted rows (`deleted_at` on `event`,
  `session`, `facilitator`, `discount`) are never purged.
- No scheduled job deletes content notices, statements of reasons, chat
  reports or moderation cases 3 years after the decision. Only case mail
  has a sweep.
- The policy does not name the outgoing email provider (policy 4.1 says
  "Outgoing email provider").
- Server log lines go to PostHog Logs. The policy names PostHog only for
  analytics and error reports (policy 4.2).
- Policy section 3 gives no purpose or legal basis for the programme data in
  section 2.4 (change history, import logs, bans, facilitator records). This
  record files them under activity 1. A lawyer should confirm the basis.
- Deleting a user in the Django admin still skips the chat, Auth0 and
  PostHog. Use `/staff/erasure/` for deletion requests instead.
- `docs/analytics.md` notes that autocapture records clicked element text.
  On facilitator and proposal tables that text is people's names. The
  `maskTextSelector` matches no template.
- The Cloud Storage bucket is public-read (`allUsers` object viewer, per
  `DEPLOYMENT.md`). Uploaded avatars are reachable by anyone with the URL.
- The code holds features the policy does not describe: Stripe ticket sales
  and plan billing (`ticket_order` stores buyer email), encounters that store
  invitees' email addresses, and listings with contact details. If they run
  in production, add entries here and update the policy.
- For data organizers control, we may act as their processor. Whether that
  needs Art. 28 terms with organizers and an Art. 30(2) record is a question
  for a lawyer.
