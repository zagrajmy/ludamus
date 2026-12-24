import type { Tool as ToolProps } from "../generated/Tool";

import { arrowTopRightOnSquareOutline } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";

/** Django's `tools/page.html`: the tool's name, a way out to a tab of its own, and its frame. */
export default function Tool({ shell, tool }: { shell: ShellProps; tool: ToolProps }) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-foreground">{tool.name}</h1>
        <Button
          href={tool.url}
          target="_blank"
          rel="noopener noreferrer"
          variant="secondary"
          icon={arrowTopRightOnSquareOutline}
        >
          {t("Open in a new tab")}
        </Button>
      </div>
      {/* SAFETY: the sandbox leaves out allow-top-navigation, so the tool cannot move this
          window. */}
      <iframe
        src={tool.url}
        title={tool.name}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        referrerPolicy="no-referrer"
        className="w-full grow min-h-[70dvh] rounded-lg border border-border bg-bg-secondary"
      />
    </Shell>
  );
}
