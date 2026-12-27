import type { SphereSetupState } from "../generated/SphereSetupState";

import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Field } from "../tessera/Field";
import { HiddenInput, Input } from "../tessera/Input";

export default function SphereSetup({
  shell,
  setup,
  csrfToken,
}: {
  shell: ShellProps;
  setup: SphereSetupState;
  csrfToken: string;
}) {
  const { t } = translator(shell.locale);
  if (setup.kind === "ready") {
    return (
      <Shell shell={shell}>
        <div className="max-w-md mx-auto space-y-4">
          <h1 className="text-2xl font-bold">{t("Your sphere is ready.")}</h1>
          <Button href={setup.destination}>{t("Continue")}</Button>
        </div>
      </Shell>
    );
  }
  return (
    <Shell shell={shell}>
      <div className="mx-auto w-full max-w-lg space-y-6 py-6 sm:py-12">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">{t("Set up your sphere")}</h1>
          <p className="text-foreground-secondary">
            {setup.kind === "lost"
              ? t("You already set up a sphere but no longer manage it. Contact us for help.")
              : t(
                  "Your sphere is your team’s home on Zagrajmy. You’ll create your first event next.",
                )}
          </p>
        </header>
        {setup.kind === "lost" ? (
          <Button href={`mailto:${shell.supportEmail}`} variant="secondary">
            {t("Contact")}
          </Button>
        ) : (
          <form method="post" action="/organize/setup/" className="space-y-5">
            <HiddenInput name="_token" value={csrfToken} />
            <Field
              name="name"
              label={t("Organization name")}
              required
              flush
              error={setup.nameError ?? undefined}
            >
              <Input maxLength={255} defaultValue={setup.name} />
            </Field>
            <div className="space-y-1">
              <Field
                name="subdomain"
                label={t("Subdomain")}
                required
                flush
                help={t("Use lowercase letters, numbers, and hyphens.")}
                error={setup.subdomainError ?? undefined}
              >
                <Input
                  maxLength={63}
                  autoCapitalize="none"
                  spellCheck={false}
                  defaultValue={setup.subdomain}
                />
              </Field>
              <p className="text-sm text-foreground-secondary [overflow-wrap:anywhere]">
                {t("Your address will end in .%(root_domain)s.", { root_domain: setup.rootDomain })}
              </p>
            </div>
            <Button>{t("Create sphere")}</Button>
          </form>
        )}
      </div>
    </Shell>
  );
}
