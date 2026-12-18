import { router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { McpAccess } from "../generated/McpAccess";

/**
 * Django's `mcp/_token_reveal.html` and the form before it: a token is shown once, with the
 * command that connects Claude Code to the endpoint; until then, a button mints one.
 */
export function McpTokenForm({
  access,
  action,
  t,
  intro,
  expiry,
}: {
  access: McpAccess;
  action: string;
  t: (msgid: string, values?: Record<string, string | number>) => string;
  intro: string;
  expiry: string;
}) {
  const [busy, setBusy] = useState(false);
  const generate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      action,
      {},
      {
        preserveScroll: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  if (access.token === null) {
    return (
      <>
        <p className="text-foreground-muted mb-6">{intro}</p>
        <form method="post" onSubmit={generate}>
          <button type="submit" className="btn btn-primary px-4 py-2 text-sm" disabled={busy}>
            <span className="btn-label">{t("Generate token")}</span>
          </button>
        </form>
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
      <pre className={pre}>
        <code>{access.token}</code>
      </pre>
      <p className="text-foreground-muted mb-2">
        {t("Connect an MCP client with the token as a Bearer header, for example:")}
      </p>
      <pre className={pre}>
        <code>{command}</code>
      </pre>
      <p className="text-foreground-muted mb-6">{expiry}</p>
    </>
  );
}
