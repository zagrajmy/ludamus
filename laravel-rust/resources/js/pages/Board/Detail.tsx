import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ListingDetail } from "../../generated/ListingDetail";
import type { OwnResponse } from "../../generated/OwnResponse";

import { Icon } from "../../components/Icon";
import { arrowLeftOutline } from "../../components/icons";
import { ShadowbanButton } from "../../components/ShadowbanDialog";
import { type Translate, translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { Field, FieldError, FieldScope, FormErrors, HelpText } from "../../tessera/Field";
import { Legend } from "../../tessera/Label";
import { Radio } from "../../tessera/Radio";
import { Textarea } from "../../tessera/Textarea";
import { StatusBadge, TagPill, seekingLabel } from "./Index";

function OwnResponseNote({ id, own, t }: { id: number; own: OwnResponse; t: Translate["t"] }) {
  const [busy, setBusy] = useState(false);
  const note = (text: string) => <p className="text-sm text-foreground-primary">{text}</p>;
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
        <Button href="/crowd/profile/parties/" visit className="w-full justify-center">
          {t("See the invitation")}
        </Button>
      </>
    );
  }
  if (own.stage === "waiting") {
    return (
      <>
        {note(t("You're interested. The author will add you to their party or let you know."))}
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          disabled={busy}
          onClick={() =>
            router.post(`/board/${id}/do/withdraw`, undefined, {
              preserveScroll: true,
              onStart: () => setBusy(true),
              onFinish: () => setBusy(false),
            })
          }
        >
          {t("Withdraw response")}
        </Button>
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
    <form onSubmit={submit} className="flex flex-col border-t border-border pt-4">
      <FormErrors errors={[errors.form]} />
      <Field
        name="message"
        label={t("Message")}
        help={t("Optional. Say a few words about yourself.")}
        error={errors.message}
      >
        <Textarea rows={3} maxLength={1000} />
      </Field>
      <fieldset aria-describedby="id_contact_help">
        <Legend>{t("Contact")}</Legend>
        <div className="flex flex-wrap gap-4">
          {contacts.map((choice) => (
            <Radio
              key={choice.value}
              name="contact"
              value={choice.value}
              defaultChecked={contacts.length === 1}
            >
              {choice.label}
            </Radio>
          ))}
        </div>
        <FieldScope
          name="contact"
          help={t("Shown to the author once you join their party.")}
          error={errors.contact}
        >
          <HelpText />
          <FieldError />
        </FieldScope>
      </fieldset>
      <Button disabled={busy} className="w-full">
        {t("I'm interested")}
      </Button>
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
  const { t, tc, n } = translator(shell.locale);
  const { card } = listing;
  const [busy, setBusy] = useState(false);
  const act = (verb: string) =>
    router.post(`/board/${card.id}/do/${verb}`, undefined, {
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  const button = (verb: string, label: string, primary = false) => (
    <Button
      type="button"
      variant={primary ? "primary" : "secondary"}
      className="w-full"
      disabled={busy}
      onClick={() => act(verb)}
    >
      {label}
    </Button>
  );
  const fact = (term: string, value: ReactNode) => (
    <div>
      <dt className="text-foreground-muted">{term}</dt>
      <dd className="text-foreground-primary">{value}</dd>
    </div>
  );
  const responds =
    listing.ownResponse || listing.canRespond || (!signedIn && card.status === "open");
  return (
    <Shell shell={shell}>
      <div className="max-w-5xl mx-auto">
        <Link
          href="/board/"
          className="inline-flex items-center gap-1 mb-4 text-sm text-foreground-muted hover:text-foreground-secondary"
        >
          <Icon icon={arrowLeftOutline} className="w-3.5 h-3.5" />
          {t("Board")}
        </Link>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 max-w-5xl mx-auto">
        <article className="lg:col-span-2 card card-body flex min-w-0 flex-col gap-4 self-start">
          {listing.headerImageUrl && (
            <img
              src={listing.headerImageUrl}
              alt=""
              width={800}
              height={400}
              className="aspect-[2/1] w-full rounded-2xl object-cover"
            />
          )}
          <div>
            <p className="flex flex-wrap items-center gap-x-3 text-sm font-medium text-coral-700 dark:text-coral-300">
              {seekingLabel(card, t)}
              <StatusBadge card={card} />
            </p>
            <h1 className="mt-1 break-words text-2xl font-bold text-foreground">{card.title}</h1>
            <p className="mt-2 break-words text-lg text-foreground-secondary">{card.what}</p>
          </div>
          {card.tags.length > 0 && (
            <ul className="flex flex-wrap gap-1" aria-label={t("Tags")}>
              {card.tags.map((tag) => (
                <li key={tag} className="flex">
                  <TagPill name={tag} />
                </li>
              ))}
            </ul>
          )}
          {listing.description && (
            <div
              className="prose prose-sm max-w-none dark:prose-invert"
              dangerouslySetInnerHTML={{ __html: listing.description }}
            />
          )}
        </article>
        <aside className="card card-body flex min-w-0 flex-col gap-4 self-start">
          <dl className="grid gap-3 text-sm break-words">
            {fact(t("When"), card.when)}
            {(card.medium || card.place) &&
              fact(t("Where"), [card.medium, card.place].filter(Boolean).join(" · "))}
            {listing.seats !== null &&
              listing.seats > 0 &&
              fact(tc("listing", "Seats"), listing.seats)}
            {fact(t("Posted by"), card.authorName)}
            {listing.partyMembers.length > 0 &&
              fact(t("Already in the party"), listing.partyMembers.join(", "))}
            {listing.isAuthor &&
              fact(
                t("Contact for your party"),
                listing.contact === "discord" ? t("Discord") : t("Account email"),
              )}
          </dl>
          {listing.isAuthor && (
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              {card.status === "draft" && button("publish", t("Publish listing"), true)}
              {card.status === "open" && (
                <>
                  {button("close", t("Close listing"))}
                  <p className="text-xs text-foreground-muted">
                    {n(
                      "Open listings close %(days)s day after publishing; you can reopen yours.",
                      "Open listings close %(days)s days after publishing; you can reopen yours.",
                      openForDays,
                      { days: openForDays },
                    )}
                  </p>
                </>
              )}
              {card.status === "closed" && button("reopen", t("Reopen listing"), true)}
              <Button
                href={`/board/${card.id}/edit/`}
                visit
                variant="secondary"
                className="w-full justify-center"
              >
                {t("Edit listing")}
              </Button>
              {card.status !== "draft" && (
                <Button
                  href={`/board/${card.id}/responses/`}
                  visit
                  variant="secondary"
                  className="w-full justify-center"
                >
                  {t("Interested (%(count)s)", { count: listing.waitingCount ?? 0 })}
                </Button>
              )}
            </div>
          )}
          {!listing.isAuthor && responds && listing.ownResponse && (
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <OwnResponseNote id={card.id} own={listing.ownResponse} t={t} />
            </div>
          )}
          {!listing.isAuthor && !listing.ownResponse && listing.canRespond && (
            <RespondForm id={card.id} contacts={responseContacts} t={t} />
          )}
          {!listing.isAuthor && !listing.ownResponse && !listing.canRespond && responds && (
            <div className="border-t border-border pt-4">
              <a
                href={`/crowd/auth0/do/login?next=${encodeURIComponent(`/board/${card.id}/`)}`}
                className="btn btn-primary w-full justify-center"
              >
                {t("Log in to respond")}
              </a>
            </div>
          )}
          {listing.hideAuthor !== null && (
            <div className="border-t border-border pt-4">
              <ShadowbanButton
                person={{ slug: listing.hideAuthor, name: card.authorName }}
                label={t("Hide this person")}
                t={t}
              />
            </div>
          )}
        </aside>
      </div>
    </Shell>
  );
}
