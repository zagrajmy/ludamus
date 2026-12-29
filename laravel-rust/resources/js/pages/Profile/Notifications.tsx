import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { SphereSubscription } from "../../generated/SphereSubscription";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { bellOutline, bellSlashOutline, envelopeOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { ProfileLayout, postForm } from "../../layouts/Profile";
import { Button } from "../../tessera/Button";
import { HiddenInput } from "../../tessera/Input";

const BADGE =
  "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-bg-tertiary text-foreground-muted";

/** Django's `user/user/notifications.html`: chat mention mail and the spheres followed. */
export default function Notifications({
  shell,
  sidebar,
  subscriptions,
  mentionMailEnabled,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  subscriptions: SphereSubscription[];
  mentionMailEnabled: boolean;
}) {
  const { t } = translator(shell.locale);
  return (
    <ProfileLayout
      shell={shell}
      sidebar={sidebar}
      title={t("Notifications")}
      closeUrl="/crowd/profile/"
    >
      <section aria-labelledby="mention-mail-heading" className="mb-8">
        <h2 id="mention-mail-heading" className="font-semibold text-sm mb-1">
          {t("Chat")}
        </h2>
        <div className="flex items-center justify-between gap-2 py-2.5 border-b border-border">
          <div className="min-w-0">
            <p className="text-sm font-medium flex flex-wrap items-center gap-2">
              <span>{t("Email me when someone mentions me")}</span>
              {!mentionMailEnabled && (
                <span className={BADGE}>
                  <Icon icon={bellSlashOutline} className="w-3.5 h-3.5" />
                  {t("Off")}
                </span>
              )}
            </p>
            <p className="text-xs text-foreground-muted mt-0.5">
              {t(
                "When a mention stays unread for 10 minutes. At most one email an hour, never for people you blocked.",
              )}
            </p>
          </div>
          <form
            action="/crowd/profile/notifications/do/mention-mail"
            method="post"
            className="shrink-0"
            onSubmit={postForm}
          >
            <HiddenInput name="enabled" value={mentionMailEnabled ? "false" : "true"} />
            <Button variant="secondary" size="sm" fullWidthMobile={false}>
              {mentionMailEnabled ? t("Turn off mention emails") : t("Turn on mention emails")}
            </Button>
          </form>
        </div>
      </section>
      <h2 className="font-semibold text-sm mb-1">{t("Spheres you follow")}</h2>
      <p className="text-sm text-foreground-muted mb-4">
        {t(
          "Announcements and new events from the spheres you follow ring the bell. Mute a subscription to silence its bell; unmute it to hear it again. Emails stop from the link in each email.",
        )}
      </p>
      <div className="flex flex-col">
        {subscriptions.length === 0 ? (
          <div className="text-center py-8">
            <Icon icon={bellOutline} className="w-10 h-10 mx-auto text-foreground-muted" />
            <p className="font-medium text-foreground-muted my-2">{t("No subscriptions yet")}</p>
            <p className="text-sm text-foreground-muted max-w-100 mx-auto">
              {t("Subscriptions appear here when you visit a sphere or subscribe to one.")}
            </p>
          </div>
        ) : (
          subscriptions.map((subscription, index) => (
            <div
              key={subscription.id}
              className={`flex items-center justify-between gap-2 py-2.5 ${index < subscriptions.length - 1 ? "border-b border-border" : ""}`}
            >
              <p className="text-sm font-medium flex flex-wrap items-center gap-2 min-w-0">
                <span className="break-words">{subscription.sphereName}</span>
                {subscription.muted && (
                  <span className={BADGE}>
                    <Icon icon={bellSlashOutline} className="w-3.5 h-3.5" />
                    {t("Muted")}
                  </span>
                )}
                {subscription.emails && (
                  <span className={BADGE}>
                    <Icon icon={envelopeOutline} className="size-3.5" />
                    {t("Emails on")}
                  </span>
                )}
              </p>
              <form
                action={`/crowd/profile/notifications/${subscription.id}/do/mute`}
                method="post"
                className="shrink-0"
                onSubmit={postForm}
              >
                <HiddenInput name="muted" value={subscription.muted ? "false" : "true"} />
                <Button variant="secondary" size="sm" fullWidthMobile={false}>
                  {subscription.muted ? t("Unmute") : t("Mute")}
                </Button>
              </form>
            </div>
          ))
        )}
      </div>
    </ProfileLayout>
  );
}
