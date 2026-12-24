import type { MentionUnsubscribe as State } from "../../generated/MentionUnsubscribe";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import {
  bellSlashOutline,
  envelopeOutline,
  exclamationCircleOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { HiddenInput } from "../../tessera/Input";

const SETTINGS_URL = "/crowd/profile/notifications/";

/** Django's `parley/mention_unsubscribe.html`: a broken link, the question, or the answer. */
export default function MentionUnsubscribe({
  shell,
  state,
  action,
}: {
  shell: ShellProps;
  state: State;
  action: string;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-md mx-auto">
        <div className="card">
          <div className="card-body px-6 py-8 sm:px-8 text-center">
            {state === "broken" && (
              <>
                <Icon
                  icon={exclamationCircleOutline}
                  className="w-10 h-10 mx-auto text-foreground-muted"
                />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("This link doesn't work")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  {t(
                    "It may have been cut off when the email was copied. You can turn mention emails off in your notification settings.",
                  )}
                </p>
                <Button href={SETTINGS_URL} className="w-full mt-6">
                  {t("Go to notification settings")}
                </Button>
              </>
            )}
            {state === "done" && (
              <>
                <Icon icon={bellSlashOutline} className="w-10 h-10 mx-auto text-primary" />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("Mention emails are off")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  {t(
                    "We won't email you when someone mentions you in a chat. You can turn these emails back on in your notification settings.",
                  )}
                </p>
                <Button href={SETTINGS_URL} variant="secondary" className="w-full mt-6">
                  {t("Go to notification settings")}
                </Button>
              </>
            )}
            {state === "confirm" && (
              <>
                <Icon icon={envelopeOutline} className="w-10 h-10 mx-auto text-primary" />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("Stop mention emails?")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  {t(
                    "You'll no longer get an email when someone mentions you in a chat and you haven't read it yet. You'll still see mentions in the chat itself.",
                  )}
                </p>
                <form method="post" data-ph-no-capture action={action} className="mt-6">
                  <CsrfField />
                  <HiddenInput name="List-Unsubscribe" value="One-Click" />
                  <Button size="btn" className="w-full">
                    {t("Turn off mention emails")}
                  </Button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}
