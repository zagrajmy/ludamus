import { router } from "@inertiajs/react";
import { useState } from "react";

import type { Candidate } from "../../generated/Candidate";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { Avatar } from "../../components/Avatar";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import {
  rectangleStackOutline,
  shieldExclamationOutline,
  userMinusOutline,
} from "../../components/icons";
import { type Translate, translator } from "../../i18n";
import { INPUT, ProfileLayout, postForm } from "../../layouts/Profile";

const SAFETY_URL = "/crowd/profile/safety/";

const setBan = (slug: string, banned: boolean) =>
  router.post(SAFETY_URL, { slug, banned: String(banned) }, { preserveScroll: true });

function Row({
  candidate,
  last,
  tr,
  onBan,
}: {
  candidate: Candidate;
  last: boolean;
  tr: Translate;
  onBan: () => void;
}) {
  const { t } = tr;
  return (
    <div
      className={`flex items-start justify-between gap-2 py-2.5${last ? "" : " border-b border-border"}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <span
          className={`rounded-full shrink-0${candidate.isShadowbanned ? " ring-2 ring-danger" : ""}`}
        >
          <Avatar name={candidate.name} url={candidate.avatarUrl} size="size-8" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium flex flex-wrap items-center gap-2 min-w-0">
            <span className="break-words" data-ph-mask="">
              {candidate.name}
            </span>
            {candidate.isShadowbanned && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-danger-bg text-danger-text">
                <Icon icon={shieldExclamationOutline} className="w-3.5 h-3.5" />
                {t("Shadowbanned")}
              </span>
            )}
          </p>
          {candidate.metSessions.length > 0 && (
            <ul className="mt-1 flex flex-col gap-0.5 text-xs text-foreground-muted">
              {candidate.metSessions.map((meet) => (
                <li key={meet.sessionId} className="min-w-0">
                  <a
                    href={`//${meet.sphereDomain}/event/${meet.eventSlug}/?session=${meet.sessionId}`}
                    title={t("%(sphere)s › %(event)s › %(session)s", {
                      sphere: meet.sphereName,
                      event: meet.eventName,
                      session: meet.title,
                    })}
                    className="block truncate hover:text-foreground"
                  >
                    {meet.sphereName} › {meet.eventName} ›{" "}
                    <span className="underline">{meet.title}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {candidate.isShadowbanned ? (
        <button
          type="button"
          className="btn btn-secondary text-sm px-3 py-1.5 shrink-0"
          onClick={() => setBan(candidate.slug, false)}
        >
          {t("Remove shadowban")}
        </button>
      ) : (
        <button type="button" className="icon-btn shrink-0" onClick={onBan}>
          <Icon icon={userMinusOutline} className="w-3.5 h-3.5" />
          <span className="sr-only">{t("Shadowban")}</span>
        </button>
      )}
    </div>
  );
}

/** Django's `user/user/safety.html`: the people met at sessions and the shadowban forms. */
export default function Safety({
  shell,
  sidebar,
  candidates,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  candidates: Candidate[];
}) {
  const tr = translator(shell.locale);
  const { t } = tr;
  const [pending, setPending] = useState<Candidate | null>(null);
  return (
    <ProfileLayout
      shell={shell}
      sidebar={sidebar}
      title={t("Safety")}
      closeUrl="/crowd/profile/"
      height="full"
    >
      <p className="text-sm text-foreground-muted mb-4">
        {t(
          "Sessions you run always look full to shadowbanned players, so they can never join, and we never tell them. You get an email when one of them signs up at an event where you run a session, or into a session you play in.",
        )}
      </p>
      <h2 className="flex items-center gap-1.5 font-semibold text-sm mb-1">
        <Icon icon={rectangleStackOutline} className="w-4 h-4" />
        {t("Players you have met")}
      </h2>
      <div className="flex flex-col">
        {candidates.length > 0 ? (
          candidates.map((candidate, index) => (
            <Row
              key={candidate.slug}
              candidate={candidate}
              last={index === candidates.length - 1}
              tr={tr}
              onBan={() => setPending(candidate)}
            />
          ))
        ) : (
          <div className="text-center py-8">
            <Icon
              icon={shieldExclamationOutline}
              className="w-10 h-10 mx-auto text-foreground-muted"
            />
            <p className="font-medium text-foreground-muted my-2">{t("No people yet")}</p>
            <p className="text-sm text-foreground-muted max-w-100 mx-auto">
              {t(
                "People you have participated in a session with will appear here, together with anyone you shadowban by username or email.",
              )}
            </p>
          </div>
        )}
      </div>
      <div className="border-t border-border mt-6 pt-4">
        <h2 className="flex items-center gap-1.5 font-semibold text-sm">
          <Icon icon={userMinusOutline} className="w-4 h-4" />
          {t("Shadowban by username or email")}
        </h2>
        <form action={SAFETY_URL} method="post" className="mt-3" onSubmit={postForm}>
          <div className="flex flex-col sm:flex-row sm:items-start gap-2">
            <div className="grow w-full">
              <label htmlFor="identifier" className="sr-only">
                {t("Username or email")}
              </label>
              <input
                type="text"
                name="identifier"
                id="identifier"
                placeholder={t("Username or email")}
                required
                className={INPUT}
              />
            </div>
            <button type="submit" className="btn btn-primary px-4 py-2 text-sm">
              <span className="btn-label">{t("Shadowban")}</span>
            </button>
          </div>
        </form>
      </div>
      <ConfirmDialog
        open={pending !== null}
        message={[
          t("Sessions you run always look full to them, so they can never join."),
          t("You'll also get an email when they sign up at an event you're participating in."),
          t("We never tell them about it."),
        ].join("\n\n")}
        labels={{
          title: t("Do you want to shadowban %(name)s?", { name: pending?.name ?? "" }),
          cancel: t("Cancel"),
          confirm: t("Shadowban"),
        }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending !== null) setBan(pending.slug, true);
        }}
      />
    </ProfileLayout>
  );
}
