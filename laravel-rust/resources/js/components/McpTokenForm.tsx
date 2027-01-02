import { router } from "@inertiajs/react";
import { type SubmitEvent, useState } from "react";

import type { McpAccess } from "../generated/McpAccess";

import { Button } from "../tessera/Button";
import { HiddenInput } from "../tessera/Input";

type TokenChoice = { title: string; permissions: string };

/** Django's `mcp/_token_reveal.html` and the forms before it. */
export function McpTokenForm({
  access,
  action,
  t,
  intro,
  organizer,
  expiry,
}: {
  access: McpAccess;
  action: string;
  t: (msgid: string, values?: Record<string, string | number>) => string;
  intro: string;
  organizer?: { event: TokenChoice; sphere: TokenChoice; shared: string };
  expiry: string;
}) {
  const [busy, setBusy] = useState(false);
  const generate = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(action, Object.fromEntries(new FormData(event.currentTarget)), {
      preserveScroll: true,
      onStart: () => {
        setBusy(true);
      },
      onFinish: () => {
        setBusy(false);
      },
    });
  };
  if (access.token === null) {
    return (
      <>
        <p className="text-foreground-muted mb-6">{intro}</p>
        {organizer ? (
          <>
            <p id="shared-permissions" className="text-foreground-muted mb-6">
              {organizer.shared}
            </p>
            {(["event", "sphere"] as const).map((kind) => {
              const { title, permissions } = organizer[kind];
              const sphere = kind === "sphere";
              return (
                <form
                  key={kind}
                  method="post"
                  action={action}
                  onSubmit={generate}
                  aria-labelledby={`${kind}-token`}
                  className={sphere ? "mt-6 border-t border-border pt-6" : undefined}
                >
                  {sphere && <HiddenInput name="scope" value="sphere_organizer" />}
                  <h2 id={`${kind}-token`} className="text-xl font-semibold mb-3 text-foreground">
                    {title}
                  </h2>
                  <p id={`${kind}-permissions`} className="text-foreground-muted mb-4">
                    {permissions}
                  </p>
                  <Button
                    variant={sphere ? "secondary" : "primary"}
                    disabled={busy}
                    aria-describedby={`shared-permissions ${kind}-permissions`}
                    data-agent-confirm={`${organizer.shared} ${permissions}`}
                  >
                    {sphere ? t("Generate sphere token") : t("Generate token")}
                  </Button>
                </form>
              );
            })}
          </>
        ) : (
          <form method="post" onSubmit={generate}>
            <Button disabled={busy}>{t("Generate token")}</Button>
          </form>
        )}
      </>
    );
  }
  const pre =
    "p-4 rounded-lg bg-bg-secondary border border-border text-sm break-all whitespace-pre-wrap mb-4";
  const command = `claude mcp add --transport http ${access.serverName} ${access.endpointUrl} \\\n  --header "Authorization: Bearer ${access.token}"`;
  return (
    <>
      <p className="text-foreground-muted mb-4">
        {t("Copy the token now — it is shown only once.")}
      </p>
      <pre className={pre} data-agent-hidden data-ph-no-capture>
        <code>{access.token}</code>
      </pre>
      <p className="text-foreground-muted mb-2">
        {t("Connect an MCP client with the token as a Bearer header, for example:")}
      </p>
      <pre className={pre} data-agent-hidden data-ph-no-capture>
        <code>{command}</code>
      </pre>
      <p className="text-foreground-muted mb-6">{expiry}</p>
    </>
  );
}
