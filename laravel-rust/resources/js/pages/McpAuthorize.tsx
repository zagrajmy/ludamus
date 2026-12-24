import type { McpConsent } from "../generated/McpConsent";

import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Field } from "../tessera/Field";
import { HiddenInput } from "../tessera/Input";
import { Select } from "../tessera/Select";

/**
 * Django's `mcp/authorize.html`: why a client cannot connect, or the consent page that
 * names it, says what it may do, and (for the organizer tools) asks which event it writes.
 * The form posts natively: approving ends in a redirect to the client, off this site.
 */
export default function McpAuthorize({
  shell,
  consent,
}: {
  shell: ShellProps;
  consent: McpConsent;
}) {
  const { t } = translator(shell.locale);
  if (consent.clientError !== null) {
    return (
      <Shell shell={shell} header={null}>
        <div className="w-full max-w-xl mx-auto px-4 py-10">
          <h1 className="text-3xl font-bold mb-3 text-foreground">
            {t("This client can't connect")}
          </h1>
          <p className="text-foreground-muted mb-3">{consent.clientError}</p>
          <p className="text-foreground-muted">
            {t(
              "Nothing was shared. Close this tab and tell the client's developer about the error above.",
            )}
          </p>
        </div>
      </Shell>
    );
  }
  const name = consent.clientName;
  const days = { token_max_age_days: consent.tokenMaxAgeDays };
  let explanation: string;
  if (!consent.mayGrant) {
    explanation =
      consent.scope === "maintainer"
        ? t("Only maintainers can connect clients to the maintainer tools.")
        : t("Only managers of this sphere can connect clients to the organizer tools.");
  } else if (consent.wantsEvent && consent.events.length === 0) {
    explanation = t("This sphere has no events yet. Create one in the panel, then connect again.");
  } else if (consent.scope === "maintainer") {
    explanation = t(
      "It will act as you with maintainer permissions for %(token_max_age_days)s days, or until you stop being a superuser.",
      days,
    );
  } else {
    explanation = t(
      "It will read this whole sphere and change the programme of one event, as you, for %(token_max_age_days)s days or until you stop managing this sphere.",
      days,
    );
  }
  return (
    <Shell shell={shell} header={null}>
      <div className="w-full max-w-xl mx-auto px-4 py-10">
        <h1 className="text-3xl font-bold mb-3 text-foreground">
          {t("Connect %(name)s?", { name })}
        </h1>
        <p className="text-foreground-muted mb-6">
          {t("Published by")} <strong className="text-foreground">{consent.clientHost}</strong>.{" "}
          {t("Connect only if you trust this site.")}
        </p>
        <p className="text-foreground-muted mb-6">{explanation}</p>
        <form method="post" action="/mcp/oauth/authorize/" className="flex flex-col gap-4">
          <HiddenInput name="pending" value={consent.pending} />
          {consent.wantsEvent && consent.events.length > 0 && (
            <Field name="event" label={t("Event")} error={consent.eventError ?? undefined}>
              <Select required>
                {consent.events.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="flex flex-wrap gap-3">
            {consent.canApprove && (
              <Button name="decision" value="approve">
                {t("Connect %(name)s", { name })}
              </Button>
            )}
            <Button variant="secondary" name="decision" value="deny" formNoValidate>
              {t("Cancel")}
            </Button>
          </div>
        </form>
      </div>
    </Shell>
  );
}
