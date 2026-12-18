import { Link, router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ListingPartyContact } from "../../generated/ListingPartyContact";
import type { ListingResponseRow } from "../../generated/ListingResponseRow";
import type { ListingResponseStage } from "../../generated/ListingResponseStage";
import type { ResponseCounts } from "../../generated/ResponseCounts";

import { Icon } from "../../components/Icon";
import { arrowLeftMini } from "../../components/icons";
import { type Translate, translator } from "../../i18n";
import { INPUT } from "../../layouts/Profile";
import { Shell, type ShellProps } from "../../layouts/Shell";

type T = Translate["t"];

/** Django's `board/_contact.html`. */
function partyContact(contact: ListingPartyContact, t: T) {
  return contact.contact === "discord"
    ? t("Discord: %(address)s", { address: contact.address })
    : t("Email: %(address)s", { address: contact.address });
}

const post = (url: string, data: FormData, setBusy: (busy: boolean) => void) =>
  router.post(url, data, {
    preserveScroll: true,
    onStart: () => setBusy(true),
    onFinish: () => setBusy(false),
  });

/** One waiting responder: add them to a party, or tell them not this time. */
function Answer({
  base,
  response,
  parties,
  t,
}: {
  base: string;
  response: ListingResponseRow;
  parties: Choice[];
  t: T;
}) {
  const [busy, setBusy] = useState(false);
  const submit = (verb: string) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    post(`${base}${response.id}/do/${verb}`, new FormData(event.currentTarget), setBusy);
  };
  const pickerId = `party-${response.id}`;
  const messageId = `decline-${response.id}`;
  return (
    <>
      <form onSubmit={submit("invite")} className="flex flex-col gap-2">
        {parties.length > 0 ? (
          <div>
            <label htmlFor={pickerId} className="block mb-1 text-sm font-medium text-foreground">
              {t("Party")}
            </label>
            <select id={pickerId} name="party" className={INPUT} defaultValue="">
              <option value="">{t("A new party")}</option>
              {parties.map((party) => (
                <option key={party.value} value={party.value}>
                  {party.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <input type="hidden" name="party" value="" />
        )}
        <div>
          <button type="submit" disabled={busy} className="btn btn-primary px-4 py-2 text-sm">
            {parties.length > 0 ? t("Add to party") : t("Add to a new party")}
          </button>
        </div>
      </form>
      <details>
        <summary className="cursor-pointer text-sm font-medium text-foreground-secondary hover:text-foreground">
          {t("Not this time")}
        </summary>
        <form onSubmit={submit("decline")} className="mt-3 flex flex-col gap-2">
          <label htmlFor={messageId} className="block text-sm font-medium text-foreground">
            {t("Message")}
          </label>
          <textarea
            id={messageId}
            name="message"
            rows={2}
            maxLength={1000}
            aria-describedby={`${messageId}-help`}
            className={INPUT}
          />
          <p id={`${messageId}-help`} className="text-xs text-foreground-muted">
            {t("Optional. They see it in their notifications.")}
          </p>
          <div>
            <button type="submit" disabled={busy} className="btn btn-secondary px-4 py-2 text-sm">
              {t("Send “Not this time”")}
            </button>
          </div>
        </form>
      </details>
    </>
  );
}

function stageNote(response: ListingResponseRow, t: T) {
  if (response.stage === "joined" && response.contact) {
    return (
      <p className="break-words text-sm text-foreground">{partyContact(response.contact, t)}</p>
    );
  }
  if (response.stage === "invited") {
    return (
      <p className="break-words text-sm text-foreground-muted">
        {response.partyName
          ? t("Invited to %(party)s. They join once they accept.", { party: response.partyName })
          : t("Invited to your party. They join once they accept.")}
      </p>
    );
  }
  if (response.declineMessage) {
    return (
      <p className="whitespace-pre-line break-words text-sm text-foreground-muted">
        {response.declineMessage}
      </p>
    );
  }
  return null;
}

function emptyCopy(tab: ListingResponseStage, t: T): [string, string] {
  switch (tab) {
    case "invited":
      return [
        t("No invitations waiting"),
        t("People you add to a party wait here until they accept."),
      ];
    case "joined":
      return [
        t("Nobody has joined yet"),
        t("Once someone accepts your invitation, you see each other's contact here."),
      ];
    case "declined":
      return [t("You haven't turned anyone down"), ""];
    default:
      return [
        t("Nobody is waiting for an answer"),
        t("People who click “I'm interested” on your listing show up here."),
      ];
  }
}

/** Django's `board/responses.html`: the author's responders by stage. */
export default function Responses({
  shell,
  listingId,
  listingTitle,
  tab,
  responses,
  counts,
  parties,
}: {
  shell: ShellProps;
  listingId: number;
  listingTitle: string;
  tab: ListingResponseStage;
  responses: ListingResponseRow[];
  counts: ResponseCounts;
  parties: Choice[];
}) {
  const { t } = translator(shell.locale);
  const base = `/board/${listingId}/responses/`;
  const tabs: [ListingResponseStage, string][] = [
    ["waiting", t("Interested (%(count)s)", { count: counts.waiting })],
    ["invited", t("Invited (%(count)s)", { count: counts.invited })],
    ["joined", t("In your party (%(count)s)", { count: counts.joined })],
    ["declined", t("Not this time (%(count)s)", { count: counts.declined })],
  ];
  const [emptyTitle, emptyText] = emptyCopy(tab, t);
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-3xl w-full mx-auto">
        <Link
          href={`/board/${listingId}/`}
          className="inline-flex items-center gap-1 mb-4 text-sm text-foreground-muted hover:text-foreground-secondary"
        >
          <Icon icon={arrowLeftMini} className="size-4" />
          <span className="break-words min-w-0">{listingTitle}</span>
        </Link>
        <h1 className="mb-2 text-2xl sm:text-3xl font-bold text-foreground">{t("Responses")}</h1>
        <p className="mb-6 text-sm text-foreground-secondary">
          {t("Contacts are shared once someone joins your party.")}
        </p>
        <div
          role="tablist"
          aria-label={t("Responses")}
          className="flex flex-wrap gap-1 rounded-xl bg-bg-tertiary p-1"
        >
          {tabs.map(([key, label]) => (
            <Link
              key={key}
              href={`${base}?tab=${key}`}
              role="tab"
              aria-selected={key === tab}
              className="flex-1 rounded-lg px-3 py-1.5 text-center text-sm font-semibold text-foreground-secondary aria-selected:bg-bg-secondary aria-selected:text-foreground aria-selected:shadow-sm"
            >
              {label}
            </Link>
          ))}
        </div>
        {responses.length > 0 ? (
          <ul className="mt-4 rounded-lg border border-border bg-bg-secondary divide-y divide-border overflow-hidden">
            {responses.map((response) => (
              <li key={response.id} className="flex flex-col gap-3 p-4">
                <div>
                  <p className="font-medium text-foreground">{response.userName}</p>
                  <p className="text-xs text-foreground-muted">
                    <time dateTime={response.createdIso}>{response.created}</time>
                  </p>
                </div>
                {response.message && (
                  <p className="whitespace-pre-line break-words text-sm text-foreground-secondary">
                    {response.message}
                  </p>
                )}
                {response.stage === "waiting" ? (
                  <Answer base={base} response={response} parties={parties} t={t} />
                ) : (
                  stageNote(response, t)
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-4 rounded-lg border border-dashed border-border p-8 text-center">
            <p className="font-medium text-foreground">{emptyTitle}</p>
            {emptyText && <p className="mt-1 text-sm text-foreground-secondary">{emptyText}</p>}
          </div>
        )}
      </div>
    </Shell>
  );
}
