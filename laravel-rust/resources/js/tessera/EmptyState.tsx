import type { ReactNode } from "react";

import { Icon, type IconData } from "../components/Icon";

/**
 * Django's `{% empty_state %}` (`components/empty_state.html`): a boxed icon, a title, an
 * optional line on what fills the space, and the actions that would.
 */
export function EmptyState({
  icon,
  title,
  text = "",
  children,
}: {
  icon: IconData;
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div className="text-center rounded-lg border border-border bg-bg-secondary px-6 py-12">
      <Icon icon={icon} className="mx-auto size-8 text-foreground-muted" />
      <p className="mt-3 font-medium text-foreground-primary">{title}</p>
      {text !== "" && <p className="mt-1 text-sm text-foreground-secondary">{text}</p>}
      {children !== undefined && <div className="mt-4">{children}</div>}
    </div>
  );
}
