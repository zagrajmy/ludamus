import type { McpAccess } from "../../generated/McpAccess";
import type { ShellProps } from "../../layouts/Shell";

import { McpTokenForm } from "../../components/McpTokenForm";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";

/** Django's `panel/mcp-token.html`: the event settings' MCP access tab. */
export default function McpToken({
  shell,
  chrome,
  access,
}: {
  shell: ShellProps;
  chrome: Chrome;
  access: McpAccess;
}) {
  const { t } = translator(shell.locale);
  const days = { token_max_age_days: access.tokenMaxAgeDays };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("MCP access")}
      subtitle={chrome.event.name}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "mcp", t)}>
        <div className="max-w-2xl">
          <h2 className="text-xl font-semibold mb-3 text-foreground">{t("MCP access token")}</h2>
          <McpTokenForm
            access={access}
            action={`/panel/event/${chrome.event.slug}/settings/mcp/`}
            t={t}
            intro={t(
              "Generate a personal token to connect an MCP client (such as Claude Code or Executor) to this event. The token can read the whole sphere and write only this event. It is valid for %(token_max_age_days)s days.",
              days,
            )}
            expiry={t(
              "The token expires after %(token_max_age_days)s days and works only while you stay a manager of this sphere. It can read the sphere and write only this event. Anyone holding it can act with those permissions — keep it secret.",
              days,
            )}
          />
        </div>
      </TabShell>
    </PanelLayout>
  );
}
