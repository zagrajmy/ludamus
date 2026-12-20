import { Link, router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { CaseChatReport } from "../../generated/CaseChatReport";
import type { CaseDetail } from "../../generated/CaseDetail";
import type { CaseKind } from "../../generated/CaseKind";
import type { CaseStatus } from "../../generated/CaseStatus";
import type { CaseTab } from "../../generated/CaseTab";
import type { InboxCase } from "../../generated/InboxCase";
import type { Pages } from "../../generated/Pages";
import type { Translate } from "../../i18n";

import { Icon, type IconData } from "../../components/Icon";
import {
  arrowLeftMini,
  checkCircleOutline,
  clockOutline,
  inboxOutline,
  paperAirplaneOutline,
} from "../../components/icons";
import { Pagination } from "../../components/Pagination";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { Field, FormErrors } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Legend } from "../../tessera/Label";
import { ChoiceList, ChoiceOption } from "../../tessera/Radio";
import { Select } from "../../tessera/Select";
import { SplitView, SplitViewList } from "../../tessera/SplitView";
import { Tab, Tabs } from "../../tessera/Tabs";
import { Textarea } from "../../tessera/Textarea";

type T = Translate["t"];

const TAB_ICONS: Record<CaseStatus, IconData> = {
  open: inboxOutline,
  waiting: clockOutline,
  closed: checkCircleOutline,
};
const BASE = "/staff/cases/";

const kindLabel = (kind: CaseKind, t: T): string =>
  ({
    notice: t("Notice form"),
    chatReport: t("Chat report"),
    email: t("Email"),
    statement: t("Own decision"),
  })[kind];

const ageBandLabel = (band: CaseChatReport["authorAgeBand"], t: T): string =>
  band === "13_15" ? t("13–15") : band === "16_plus" ? t("16+") : t("age not confirmed");

const statusLabel = (status: CaseStatus, t: T): string =>
  ({ open: t("Open"), waiting: t("Waiting"), closed: t("Closed") })[status];

/** Posts a form as fields through Inertia, so the flash and the page arrive together. */
const post = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const form = event.currentTarget;
  router.post(form.getAttribute("action") ?? "", Object.fromEntries(new FormData(form)), {
    preserveScroll: true,
  });
};

function CaseList({
  tabs,
  status,
  cases,
  pages,
  fullPath,
  opened,
  translate,
}: {
  tabs: CaseTab[];
  status: CaseStatus;
  cases: InboxCase[];
  pages: Pages;
  fullPath: string;
  opened: number | null;
  translate: Translate;
}) {
  const { t } = translate;
  return (
    <section aria-labelledby="cases-heading" className="flex flex-col gap-3">
      <h1 id="cases-heading" className="text-2xl font-bold text-foreground">
        {t("Cases")}
      </h1>
      <Tabs variant="segment" label={t("Case status")}>
        {tabs.map((tab) => (
          <Tab
            key={tab.status}
            tabKey={tab.status}
            href={`${BASE}?status=${tab.status}`}
            active={tab.status === status}
            icon={TAB_ICONS[tab.status]}
          >
            {statusLabel(tab.status, t)}{" "}
            <span className="font-normal text-foreground-muted">{tab.count}</span>
          </Tab>
        ))}
      </Tabs>
      {cases.length > 0 ? (
        <>
          <ul className="flex flex-col gap-1">
            {cases.map((row) => (
              <li key={row.id}>
                <Link
                  href={`${BASE}${row.id}/`}
                  aria-current={row.id === opened ? "page" : undefined}
                  className="flex flex-col gap-1 rounded-xl px-3 py-2 hover:bg-bg-tertiary aria-[current=page]:bg-bg-tertiary"
                >
                  <span className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="tabular-nums text-foreground-muted">{row.reference}</span>
                    {row.childSafety && (
                      <span className="rounded-md bg-danger px-1.5 py-0.5 font-bold text-white">
                        {t("Child safety")}
                      </span>
                    )}
                    <span className="rounded-md bg-bg-tertiary px-1.5 py-0.5 font-semibold text-foreground-secondary">
                      {kindLabel(row.kind, t)}
                    </span>
                    <time className="ms-auto text-foreground-muted" dateTime={row.createdAt}>
                      {row.age}
                    </time>
                  </span>
                  <span className="font-semibold text-foreground text-pretty" data-ph-no-capture="">
                    {row.title || kindLabel(row.kind, t)}
                  </span>
                  {row.assigneeName && (
                    <span className="text-xs text-foreground-muted" data-ph-mask="">
                      {t("Handled by %(name)s", { name: row.assigneeName })}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          <Pagination pages={pages} path={fullPath} translate={translate} />
        </>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-2xl bg-bg-secondary p-8 text-center">
          <Icon icon={inboxOutline} className="size-10 text-foreground-muted" />
          <p className="font-semibold text-foreground">{t("No cases here")}</p>
        </div>
      )}
    </section>
  );
}

/** Django's decision form: the choices re-word the statement preview as they change. */
function DecisionForm({ detail, t }: { detail: CaseDetail; t: T }) {
  const form = detail.form;
  const [decision, setDecision] = useState(form.decision);
  const preview = (event: FormEvent<HTMLFormElement>) => {
    const data = Object.fromEntries(new FormData(event.currentTarget));
    delete data._token;
    router.reload({ data, only: ["detail"], preserveUrl: true } as Parameters<
      typeof router.reload
    >[0]);
  };
  return (
    <form
      method="post"
      action={`${BASE}${detail.id}/do/decide`}
      onSubmit={post}
      onChange={preview}
      className="flex flex-col gap-3"
    >
      <FormErrors errors={[form.errors.__all__]} />
      <div className="flex gap-y-0.5 not-last:mb-4 flex-col">
        <fieldset>
          <Legend>{t("Decision")}</Legend>
          <ChoiceList>
            {detail.decisions.map((choice, index) => (
              <ChoiceOption
                key={choice.value}
                type="radio"
                id={`id_decision_${index}`}
                name="decision"
                value={choice.value}
                checked={decision === choice.value}
                onChange={() => setDecision(choice.value)}
              >
                {choice.label}
              </ChoiceOption>
            ))}
          </ChoiceList>
        </fieldset>
      </div>
      <Field name="ground" label={t("Ground")}>
        <Select defaultValue={form.ground}>
          <option value="">{t("None: no action")}</option>
          {detail.grounds.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        name="legal_provision"
        label={t("Provision of law")}
        help={t("With illegal content as the ground, e.g. art. 190 § 1 k.k.")}
        error={form.errors.legal_provision}
      >
        <Input defaultValue={form.legalProvision} maxLength={255} />
      </Field>
      <Field
        name="suspended_until"
        label={t("Suspended until")}
        help={t("For a suspension: its last day.")}
        error={form.errors.suspended_until}
      >
        <Input type="date" defaultValue={form.suspendedUntil} />
      </Field>
      <Field
        name="decision_text"
        label={t("Decision text")}
        required
        help={t(
          "The reporter and the person affected both read it. Give the facts; never name the reporter.",
        )}
        error={form.errors.decision_text}
      >
        <Textarea maxLength={5000} defaultValue={form.decisionText} />
      </Field>
      {detail.notices.length > 0 && (
        <Field
          name="affected_account"
          label={t("Account affected")}
          help={t(
            "Username, slug or email of the account whose content this is; it gets the statement of reasons.",
          )}
        >
          <Input defaultValue={form.affectedAccount} maxLength={255} />
        </Field>
      )}
      <div
        aria-live="polite"
        className="rounded-xl bg-bg-tertiary px-3 py-2 text-sm leading-relaxed text-foreground"
      >
        <p className="font-semibold">{t("Statement of reasons the person affected gets:")}</p>
        {detail.statement ? (
          <p className="whitespace-pre-line" data-ph-no-capture="">
            {detail.statement}
          </p>
        ) : (
          <p>{t("None: with no action taken, only the reporters hear the outcome.")}</p>
        )}
      </div>
      <Button>{t("Confirm decision")}</Button>
      <p className="text-xs text-foreground-muted">
        {t(
          "Reporters hear the outcome and the person affected gets the statement of reasons by email, as from the admin. Removed chat messages are deleted for everyone.",
        )}
      </p>
    </form>
  );
}

function Detail({ detail, t }: { detail: CaseDetail; t: T }) {
  return (
    <div className="grid gap-6 items-start xl:grid-cols-[minmax(0,1fr)_24rem]">
      <article aria-labelledby="case-heading" className="flex flex-col gap-5 min-w-0">
        <Link
          href={`${BASE}?status=${detail.status}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground-muted hover:text-foreground"
        >
          <Icon icon={arrowLeftMini} className="size-4" />
          {t("Cases")}
        </Link>
        <header className="flex flex-col gap-2">
          <p className="text-sm tabular-nums text-foreground-muted">{detail.reference}</p>
          <h2
            id="case-heading"
            className="text-2xl font-bold text-foreground text-pretty"
            data-ph-no-capture=""
          >
            {detail.title || kindLabel(detail.kind, t)}
          </h2>
          <p className="text-sm text-foreground-muted">
            {kindLabel(detail.kind, t)}
            {detail.childSafety && ` · ${t("Child safety")}`} ·{" "}
            <time dateTime={detail.createdAt}>{detail.created}</time>
            {detail.replyTo && (
              <>
                {" · "}
                <span data-ph-block="">{detail.replyTo}</span>
              </>
            )}
          </p>
          <form
            method="post"
            action={`${BASE}${detail.id}/do/assign`}
            onSubmit={post}
            className="flex flex-wrap items-end gap-2"
          >
            <Field name="assignee" label={t("Handled by")}>
              <Select defaultValue={detail.assigneeId === null ? "" : String(detail.assigneeId)}>
                <option value="">{t("Nobody")}</option>
                {detail.staff.map((member) => (
                  <option key={member.value} value={member.value}>
                    {member.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary" size="sm" fullWidthMobile={false}>
              {t("Assign case")}
            </Button>
          </form>
        </header>
        <section aria-labelledby="thread-heading" className="flex flex-col gap-3">
          <h3 id="thread-heading" className="text-base font-semibold text-foreground">
            {t("Thread")}
          </h3>
          <p className="text-sm text-foreground-secondary">
            {t(
              "Talk the case over in the chat: its thread, with every event and email noted, is pinned on top under “On this page”.",
            )}
          </p>
          {detail.emails.length > 0 && (
            <ol className="flex flex-col gap-3">
              {detail.emails.map((email, index) => (
                <li
                  key={index}
                  className={`flex flex-col gap-1 rounded-2xl px-4 py-3 ${email.outgoing ? "bg-bg-tertiary" : "border border-border bg-bg-secondary"}`}
                >
                  <span className="flex flex-wrap items-baseline gap-2 text-sm">
                    <span className="font-semibold text-foreground" data-ph-block="">
                      {email.outgoing
                        ? t("%(name)s to %(address)s", {
                            name: email.sentByName,
                            address: email.address,
                          })
                        : t("%(name)s (email)", {
                            name: email.name || email.address,
                          })}
                    </span>
                    <time className="text-xs text-foreground-muted" dateTime={email.createdAt}>
                      {email.created}
                    </time>
                  </span>
                  <span className="text-sm font-medium text-foreground" data-ph-no-capture="">
                    {email.subject}
                  </span>
                  <span
                    className="text-sm leading-relaxed whitespace-pre-line text-foreground"
                    data-ph-no-capture=""
                    data-ph-block=""
                  >
                    {email.body}
                  </span>
                  {email.attachments > 0 && (
                    <span className="text-xs text-foreground-muted">
                      {t("%(count)s attachments, kept in the staff mailbox", {
                        count: email.attachments,
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
          {detail.replyTo && (
            <form
              method="post"
              action={`${BASE}${detail.id}/do/reply`}
              onSubmit={post}
              className="flex flex-col gap-2 rounded-2xl border border-border bg-bg-secondary p-3"
            >
              <Field
                name="body"
                label={t("Reply as the staff address")}
                required
                error={detail.replyError || undefined}
              >
                <Textarea maxLength={10000} />
              </Field>
              <div className="flex flex-wrap justify-end gap-2">
                <Button icon={paperAirplaneOutline} fullWidthMobile={false}>
                  {t("Send by email")}
                </Button>
              </div>
            </form>
          )}
        </section>
      </article>
      <aside className="flex flex-col gap-4 min-w-0" aria-label={t("Content and decision")}>
        {detail.notices.map((notice, index) => (
          <section
            key={index}
            className="card p-4 flex flex-col gap-2"
            aria-label={t("Notice of illegal content")}
          >
            <h3 className="text-sm font-semibold text-foreground-secondary">
              {t("Notice of illegal content")}
            </h3>
            <a
              href={notice.url}
              className="text-sm break-all underline"
              rel="noreferrer"
              data-ph-no-capture=""
            >
              {notice.url}
            </a>
            <blockquote
              className="rounded-xl bg-bg-tertiary px-3 py-2 text-sm leading-relaxed whitespace-pre-line text-foreground"
              data-ph-no-capture=""
              data-ph-block=""
            >
              {notice.explanation}
            </blockquote>
            {notice.reporterName && (
              <p className="text-sm text-foreground-secondary" data-ph-block="">
                {t("Sent by %(name)s", { name: notice.reporterName })}
              </p>
            )}
          </section>
        ))}
        {detail.chatReports.map((report, index) => (
          <section
            key={index}
            className="card p-4 flex flex-col gap-2"
            aria-label={t("Reported content")}
          >
            <h3 className="text-sm font-semibold text-foreground-secondary">
              {t("Reported content")}
            </h3>
            <p className="text-xs text-foreground-muted">
              {report.roomId}
              {report.writtenAt !== "" && (
                <>
                  {" · "}
                  <time dateTime={report.writtenAt}>{report.written}</time>
                </>
              )}
            </p>
            <blockquote
              className="rounded-xl bg-bg-tertiary px-3 py-2 text-sm leading-relaxed whitespace-pre-line text-foreground"
              data-ph-no-capture=""
              data-ph-block=""
            >
              {report.body || t("The chat no longer holds this message.")}
            </blockquote>
            <p className="text-sm text-foreground" data-ph-block="">
              {t("Author: %(name)s", { name: report.authorName || "—" })}
              {" · "}
              {ageBandLabel(report.authorAgeBand, t)}
              {report.authorAccountAge !== "" && (
                <>
                  {" · "}
                  {t("account %(since)s old", { since: report.authorAccountAge })}
                </>
              )}
            </p>
            {report.reason && (
              <p className="text-sm text-foreground-secondary" data-ph-no-capture="">
                {t("%(name)s reported it: %(reason)s", {
                  name: report.reporterName,
                  reason: report.reason,
                })}
              </p>
            )}
          </section>
        ))}
        <section className="card p-4 flex flex-col gap-3" aria-labelledby="decision-heading">
          <h3 id="decision-heading" className="text-sm font-semibold text-foreground-secondary">
            {t("Decision")}
          </h3>
          {detail.verdict && (
            <>
              <p className="text-sm text-foreground">
                {detail.verdict.decision}
                {detail.verdict.ground && ` · ${detail.verdict.ground}`}
                {detail.verdict.decidedByName &&
                  ` · ${t("decided by %(name)s", { name: detail.verdict.decidedByName })}`}
              </p>
              <p
                className="text-sm text-foreground-secondary whitespace-pre-line"
                data-ph-no-capture=""
              >
                {detail.verdict.decisionText}
              </p>
              <p className="text-xs text-foreground-muted">
                {t(
                  "An appeal comes back to this case. Someone other than the person who decided reviews it; a changed decision is made again by hand in the admin.",
                )}
              </p>
            </>
          )}
          {detail.decidable ? (
            <DecisionForm key={detail.id} detail={detail} t={t} />
          ) : detail.status !== "closed" ? (
            <form method="post" action={`${BASE}${detail.id}/do/close`} onSubmit={post}>
              <Button variant="secondary" fullWidthMobile={false}>
                {t("Close case")}
              </Button>
            </form>
          ) : (
            !detail.verdict && (
              <p className="text-sm text-foreground-secondary">
                {t("Closed with nothing to decide.")}
              </p>
            )
          )}
        </section>
      </aside>
    </div>
  );
}

/** Django's `staff/cases.html`: the inbox beside the opened case. */
export default function Cases({
  shell,
  tabs,
  status,
  cases,
  pages,
  fullPath,
  faq,
  detail,
  parleyRoom,
}: {
  shell: ShellProps;
  tabs: CaseTab[];
  status: CaseStatus;
  cases: InboxCase[];
  pages: Pages;
  fullPath: string;
  faq: string;
  detail: CaseDetail | null;
  parleyRoom: string;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} parleyRoom={parleyRoom}>
      <SplitView opened={detail !== null}>
        <SplitViewList opened={detail !== null}>
          <CaseList
            tabs={tabs}
            status={status}
            cases={cases}
            pages={pages}
            fullPath={fullPath}
            opened={detail?.id ?? null}
            translate={translator(shell.locale)}
          />
        </SplitViewList>
        {detail && <Detail detail={detail} t={t} />}
      </SplitView>
      <details className="mt-10 rounded-2xl border border-border bg-bg-secondary px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-foreground">
          {t("Moderation FAQ (internal guidance, not legal advice)")}
        </summary>
        <div
          className="prose max-w-none mt-4 text-foreground"
          dangerouslySetInnerHTML={{ __html: faq }}
        />
      </details>
    </Shell>
  );
}
