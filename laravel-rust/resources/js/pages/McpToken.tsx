import type { McpAccess } from "../generated/McpAccess";

import { McpTokenForm } from "../components/McpTokenForm";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `mcp/token.html`: a superuser's token for the maintainer endpoint. */
export default function McpToken({ shell, access }: { shell: ShellProps; access: McpAccess }) {
  const { t } = translator(shell.locale);
  const days = { token_max_age_days: access.tokenMaxAgeDays };
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-2xl mx-auto px-4 py-10">
        <h1 className="text-3xl font-bold mb-3 text-foreground">{t("MCP access token")}</h1>
        <McpTokenForm
          access={access}
          action="/mcp/token/"
          t={t}
          intro={t(
            "Generate a personal token to connect an MCP client (such as Claude Code or Executor) to the maintainer API. The token is valid for %(token_max_age_days)s days.",
            days,
          )}
          expiry={t(
            "The token expires after %(token_max_age_days)s days and works only while your account stays a superuser. Anyone holding it can act with your permissions — keep it secret.",
            days,
          )}
        />
      </div>
    </Shell>
  );
}
