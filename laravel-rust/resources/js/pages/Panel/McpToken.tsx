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
  const event = {
    title: t("Event token"),
    permissions: t("Among existing events, this token can edit only this one."),
  };
  const sphere = {
    title: t("Sphere token: %(sphere)s", { sphere: shell.sphereName }),
    permissions: t("This token can read and edit all current and future events in this sphere."),
  };
  const granted = access.scope === "sphere_organizer" ? sphere : event;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("MCP access")}
      subtitle={chrome.event.name}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "mcp", t)}>
        {access.canMint ? (
          <div className="max-w-2xl">
            {access.token !== null && (
              <>
                <h2 className="text-xl font-semibold mb-3 text-foreground">{granted.title}</h2>
                <p className="text-foreground-muted mb-2">
                  {t(
                    "This token can read the whole sphere, create events and change sphere settings. It cannot delete events.",
                  )}
                </p>
                <p className="text-foreground-muted mb-4">{granted.permissions}</p>
              </>
            )}
            <McpTokenForm
              access={access}
              action={`/panel/event/${chrome.event.slug}/settings/mcp/`}
              t={t}
              intro={t(
                "Generate a personal token to connect an MCP client such as Claude Code or Executor. Tokens expire after %(token_max_age_days)s days.",
                days,
              )}
              organizer={{
                event,
                sphere,
                shared: t(
                  "Both tokens can read the whole sphere, create events and change sphere settings. Neither can delete events.",
                ),
              }}
              expiry={t(
                "Keep this token secret. Anyone with it has these permissions for %(token_max_age_days)s days or until you lose permission to manage this sphere.",
                days,
              )}
            />
          </div>
        ) : (
          <p className="text-foreground-muted">
            {t("You need permission to manage this sphere to generate MCP tokens.")}
          </p>
        )}
      </TabShell>
    </PanelLayout>
  );
}
