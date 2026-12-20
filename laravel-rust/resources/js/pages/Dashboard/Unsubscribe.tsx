import type { SphereUnsubscribe as State } from "../../generated/SphereUnsubscribe";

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

const DASHBOARD_URL = "/dashboard/";
const NAMED = "<strong>%(sphere_name)s</strong>";

/** A translated sentence with the sphere's name set in bold where the catalog puts it. */
function WithSphere({ sentence, sphereName }: { sentence: string; sphereName: string }) {
  const [before, after = ""] = sentence.split(NAMED);
  return (
    <>
      {before}
      <strong>{sphereName}</strong>
      {after}
    </>
  );
}

/** Django's `dashboard/unsubscribe.html`: a broken link, the question, or the answer. */
export default function Unsubscribe({
  shell,
  state,
  sphereName,
  action,
}: {
  shell: ShellProps;
  state: State;
  sphereName: string;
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
                    "It may have been cut off when the email was copied. You can manage what you follow on your dashboard.",
                  )}
                </p>
                <Button href={DASHBOARD_URL} size="btn" className="w-full mt-6">
                  {t("Go to dashboard")}
                </Button>
              </>
            )}
            {state === "done" && (
              <>
                <Icon icon={bellSlashOutline} className="w-10 h-10 mx-auto text-primary" />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("You're unsubscribed")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  <WithSphere
                    sentence={t(
                      "We won't email you when <strong>%(sphere_name)s</strong> announces an event. You can subscribe again from your dashboard.",
                    )}
                    sphereName={sphereName}
                  />
                </p>
              </>
            )}
            {state === "confirm" && (
              <>
                <Icon icon={envelopeOutline} className="w-10 h-10 mx-auto text-primary" />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("Stop these emails?")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  <WithSphere
                    sentence={t(
                      "You'll no longer get an email when <strong>%(sphere_name)s</strong> announces an event.",
                    )}
                    sphereName={sphereName}
                  />
                </p>
                <form method="post" data-ph-no-capture action={action} className="mt-6">
                  <CsrfField />
                  <HiddenInput name="List-Unsubscribe" value="One-Click" />
                  <Button size="btn" className="w-full">
                    {t("Unsubscribe")}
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
