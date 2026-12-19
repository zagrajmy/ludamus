import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ListingDetail } from "../../generated/ListingDetail";
import type { OwnResponse } from "../../generated/OwnResponse";

import { Icon } from "../../components/Icon";
import { arrowLeftMini, clockMini, mapPinMini, userMini } from "../../components/icons";
import { type Translate, translator } from "../../i18n";
import { INPUT } from "../../layouts/Profile";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { StatusBadge, TagPill, seekingLabel } from "./Index";

const LABEL = "block mb-1 text-sm font-medium text-foreground";
const HELP = "mt-1 text-xs text-foreground-muted";

/** Django's `board/_respond.html`: the viewer's side of a listing they did not write. */
function OwnResponseNote({ id, own, t }: { id: number; own: OwnResponse; t: Translate["t"] }) {
  const [busy, setBusy] = useState(false);
  const note = (text: string) => <p className="text-sm text-foreground">{text}</p>;
  if (own.stage === "joined" && own.authorContact) {
    const { contact, address } = own.authorContact;
    return (
      <>
        {note(t("You're in the author's party."))}
        <p className="break-words text-sm text-foreground-secondary">
          {contact === "discord"
            ? t("Author's Discord: %(address)s", { address })
            : t("Author's email: %(address)s", { address })}
        </p>
      </>
    );
  }
  if (own.stage === "invited") {
    return (
      <>
        {note(t("The author invited you to their party. Accept the invitation to swap contacts."))}
        <Link
          href="/crowd/profile/parties/"
          className="btn btn-primary px-4 py-2 text-sm justify-center"
        >
          {t("See the invitation")}
        </Link>
      </>
    );
  }
  if (own.stage === "waiting") {
    return (
      <>
        {note(t("You're interested. The author will add you to their party or let you know."))}
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            router.post(`/board/${id}/do/withdraw`, undefined, {
              preserveScroll: true,
              onStart: () => setBusy(true),
              onFinish: () => setBusy(false),
            })
          }
          className="btn btn-secondary px-4 py-2 text-sm"
        >
          {t("Withdraw response")}
        </button>
      </>
    );
  }
  if (own.stage === "declined") {
    return (
      <>
        {note(t("Not this time."))}
        {own.declineMessage && (
          <p className="break-words text-sm text-foreground-secondary">{own.declineMessage}</p>
        )}
      </>
    );
  }
  return note(t("The listing closed. You weren't chosen this time."));
}

/** Django's `ListingResponseForm`: a message and the channel the party reaches them on. */
function RespondForm({ id, contacts, t }: { id: number; contacts: Choice[]; t: Translate["t"] }) {
  const errors = (usePage().props.errors ?? {}) as Record<string, string>;
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(`/board/${id}/do/respond`, new FormData(event.currentTarget), {
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <label htmlFor="id_message" className={LABEL}>
          {t("Message")}
        </label>
        <textarea
          id="id_message"
          name="message"
          rows={3}
          maxLength={1000}
          aria-invalid={errors.message ? true : undefined}
          aria-describedby={errors.message ? "id_message_error id_message_help" : "id_message_help"}
          className={INPUT}
        />
        <p id="id_message_help" className={HELP}>
          {t("Optional. Say a few words about yourself.")}
        </p>
        {errors.message && (
          <p id="id_message_error" className="mt-1 text-sm text-danger">
            {errors.message}
          </p>
        )}
      </div>
      <fieldset aria-describedby="id_contact_help">
        <legend className={LABEL}>{t("Contact")}</legend>
        <div className="flex flex-wrap gap-4">
          {contacts.map((choice) => (
            <label key={choice.value} className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="radio"
                name="contact"
                value={choice.value}
                defaultChecked={contacts.length === 1}
              />
              {choice.label}
            </label>
          ))}
        </div>
        <p id="id_contact_help" className={HELP}>
          {t("Shown to the author once you join their party.")}
        </p>
        {errors.contact && <p className="mt-1 text-sm text-danger">{errors.contact}</p>}
      </fieldset>
      <button type="submit" disabled={busy} className="btn btn-primary px-4 py-2 text-sm">
        {t("I'm interested")}
      </button>
    </form>
  );
}

/** Django's `board/detail.html`. */
export default function Detail({
  shell,
  listing,
  responseContacts,
  signedIn,
  openForDays,
}: {
  shell: ShellProps;
  listing: ListingDetail;
  responseContacts: Choice[];
  signedIn: boolean;
  openForDays: number;
}) {
  const { t } = translator(shell.locale);
  const { card } = listing;
  const [busy, setBusy] = useState(false);
  const act = (verb: string) =>
    router.post(`/board/${card.id}/do/${verb}`, undefined, {
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  const button = (verb: string, label: string, primary = false) => (
    <button
      type="button"
      disabled={busy}
      onClick={() => act(verb)}
      className={`btn ${primary ? "btn-primary" : "btn-secondary"} px-4 py-2 text-sm`}
    >
      {label}
    </button>
  );
  return (
    <Shell shell={shell} header={null}>
      <article className="max-w-3xl w-full mx-auto">
        <Link
          href="/board/"
          className="inline-flex items-center gap-1 text-sm text-foreground-secondary hover:text-foreground"
        >
          <Icon icon={arrowLeftMini} className="size-4" />
          {t("Board")}
        </Link>
        {listing.headerImageUrl && (
          <img
            src={listing.headerImageUrl}
            alt=""
            width={800}
            height={400}
            className="mt-4 aspect-[2/1] w-full rounded-2xl object-cover"
          />
        )}
        <p className="mt-4 flex flex-wrap items-center gap-3 text-sm font-medium text-coral-700 dark:text-coral-300">
          {seekingLabel(card, t)}
          <StatusBadge card={card} t={t} />
        </p>
        <h1 className="mt-1 break-words text-2xl sm:text-3xl font-bold text-foreground">
          {card.title}
        </h1>
        <p className="mt-2 break-words text-foreground-secondary">{card.what}</p>
        {card.tags.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1" aria-label={t("Tags")}>
            {card.tags.map((tag) => (
              <li key={tag} className="flex">
                <TagPill name={tag} />
              </li>
            ))}
          </ul>
        )}
        <dl className="mt-4 grid gap-2 text-sm text-foreground-secondary">
          <div className="flex min-w-0 items-start gap-2">
            <dt>
              <Icon icon={clockMini} className="size-4 mt-0.5" />
              <span className="sr-only">{t("When")}</span>
            </dt>
            <dd className="min-w-0 break-words">{card.when}</dd>
          </div>
          {(card.medium || card.place) && (
            <div className="flex min-w-0 items-start gap-2">
              <dt>
                <Icon icon={mapPinMini} className="size-4 mt-0.5" />
                <span className="sr-only">{t("Where")}</span>
              </dt>
              <dd className="min-w-0 break-words">
                {[card.medium, card.place].filter(Boolean).join(" · ")}
              </dd>
            </div>
          )}
          <div className="flex min-w-0 items-start gap-2">
            <dt>
              <Icon icon={userMini} className="size-4 mt-0.5" />
              <span className="sr-only">{t("Author")}</span>
            </dt>
            <dd className="min-w-0 break-words">{card.authorName}</dd>
          </div>
          {listing.seats !== null && (
            <div className="flex gap-2">
              <dt>{t("Seats")}:</dt>
              <dd>{listing.seats}</dd>
            </div>
          )}
          {listing.partyMembers.length > 0 && (
            <div className="flex gap-2">
              <dt>{t("Already in the party")}:</dt>
              <dd className="min-w-0 break-words">{listing.partyMembers.join(", ")}</dd>
            </div>
          )}
          {listing.isAuthor && (
            <div className="flex gap-2">
              <dt>{t("Contact for your party")}:</dt>
              <dd>{listing.contact === "discord" ? t("Discord") : t("Account email")}</dd>
            </div>
          )}
        </dl>
        {listing.description && (
          <div
            className="prose mt-6 max-w-none break-words"
            dangerouslySetInnerHTML={{ __html: listing.description }}
          />
        )}
        {listing.isAuthor && (
          <section
            aria-label={t("Your listing")}
            className="mt-8 flex flex-col gap-3 rounded-lg border border-border bg-bg-secondary p-4"
          >
            {card.status === "draft" && button("publish", t("Publish listing"), true)}
            {card.status === "open" && (
              <>
                <p className="text-sm text-foreground-secondary">
                  {t("Open listings close %(days)s days after publishing; you can reopen yours.", {
                    days: openForDays,
                  })}
                </p>
                <div>{button("close", t("Close listing"))}</div>
              </>
            )}
            {card.status === "closed" && <div>{button("reopen", t("Reopen listing"))}</div>}
            <div>
              <Link
                href={`/board/${card.id}/edit/`}
                className="btn btn-secondary px-4 py-2 text-sm"
              >
                {t("Edit listing")}
              </Link>
            </div>
            {card.status !== "draft" && (
              <div>
                <Link
                  href={`/board/${card.id}/responses/`}
                  className="btn btn-secondary px-4 py-2 text-sm"
                >
                  {t("Interested (%(count)s)", { count: listing.waitingCount ?? 0 })}
                </Link>
              </div>
            )}
          </section>
        )}
        {!listing.isAuthor &&
          (listing.ownResponse || listing.canRespond || (!signedIn && card.status === "open")) && (
            <section
              aria-label={t("Your response")}
              className="mt-8 flex flex-col gap-3 rounded-lg border border-border bg-bg-secondary p-4"
            >
              {listing.ownResponse ? (
                <OwnResponseNote id={card.id} own={listing.ownResponse} t={t} />
              ) : listing.canRespond ? (
                <RespondForm id={card.id} contacts={responseContacts} t={t} />
              ) : (
                <a
                  href={`/crowd/auth0/do/login?next=${encodeURIComponent(`/board/${card.id}/`)}`}
                  className="btn btn-primary px-4 py-2 text-sm justify-center"
                >
                  {t("Log in to respond")}
                </a>
              )}
            </section>
          )}
      </article>
    </Shell>
  );
}
