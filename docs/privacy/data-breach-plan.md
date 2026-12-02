# Personal data breach plan (Art. 33 and 34 GDPR)

A breach is any security incident that leads to personal data being lost,
destroyed, changed, disclosed or accessed without authorisation. It counts
even if it was an accident and even if nobody misused the data.

## Who does what

- Anyone who spots a possible breach writes at once to
  <support@zagrajmy.net> and to the staff chat. Say what you saw and when.
- The service administrator, Radosław Ganczarek (privacy policy 1.1),
  decides what to do and whether to notify.
- Processors must tell us without undue delay (Art. 33(2)). The list is in
  [records-of-processing.md](records-of-processing.md#processors-and-other-recipients).

## Steps

**0h: notice and record.** Open a breach log entry (template below). The
72-hour clock starts when we are reasonably sure a breach happened. It runs
through weekends.

**0–4h: contain.** Stop the leak. Revoke access, lock accounts, take a page
or the chat Worker offline if needed. Rotate any secret that may be exposed:
`SECRET_KEY`, `CREDENTIALS_ENCRYPTION_KEY`, `PARLEY_SIGNING_PRIVATE_KEY`,
`PARLEY_MENTIONS_SECRET`, Auth0 client secret, `GS_CREDENTIALS_JSON`,
`EMAIL_URL` password, webhook secrets. Keep logs as evidence.

**4–24h: assess risk to people.** Write down:

- how likely harm is, and how bad it would be;
- how many people are affected;
- what kinds of data (email, chat messages, reports of illegal content, age
  range);
- whether minors are involved (users aged 13–15, children added by
  guardians). That raises the severity.

**Within 72h: notify UODO**, unless the breach is unlikely to put anyone's
rights at risk. Use the UODO breach notification form (e-service on
biznes.gov.pl), linked from <https://uodo.gov.pl>. The notification must
contain (Art. 33(3)):

- (a) what happened, the kinds and rough number of people and records;
- (b) a contact point: <support@zagrajmy.net> (no DPO is appointed);
- (c) the likely consequences;
- (d) what we did or plan to do, including steps to limit harm.

If we do not know everything yet, send what we have and add the rest in
phases (Art. 33(4)). If we notify after 72h, say why.

**Without undue delay: tell affected people when the risk is high**
(Art. 34). Write in plain language. Say what happened, what data it touched,
what it may mean for them, what we did, what they can do (for example watch
for phishing, change a reused password), and how to reach us. If writing to
each person is not feasible, publish a notice on the site instead.

**Tell event organizers** when the breach touches data they control
(privacy policy 1.2: personal data answers, participant lists, bans). They
are separate controllers and decide on their own notifications.

Whether a breach must be reported, or people told, is a judgement call.
When unsure, ask a lawyer, but do not let the 72 hours pass while waiting.

## Where to look first

- **Cloudflare:** security events and WAF, traffic analytics, logs of the
  `ludamus-parley` Worker and the Email Workers, account audit log.
- **PostHog:** Logs (server log lines), error tracking, project activity log.
- **Auth0:** tenant logs (logins, failed logins, admin changes).
- **OVH hosting:** Coolify and container logs, SSH logins, OVH account
  alerts, the zagrajmy.net mailbox.
- **Google Cloud Storage:** bucket IAM changes and audit logs.
- **Database:** `django_admin_log`, who has `is_staff`, recent changes to
  `user`.

## Breach log template

Art. 33(5) requires a log of every breach, including ones not reported.

```text
Breach ID:
Date and time found:            Found by:
What happened:
Data affected:
People affected (kinds, count, minors?):
Risk assessment (likelihood, severity, reasoning):
Notified UODO?  yes / no   When:        Reference:
Why not, if no:
Notified people?  yes / no   When:        How:
Notified organizers / processors?  When:
Actions taken:
Closed on:
```
