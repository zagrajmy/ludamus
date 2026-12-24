import { Icon } from "../components/Icon";
import { informationCircleOutline } from "../components/icons";

/** Django's `components/info_popover.html`: an info icon that opens a short explanation. */
export function InfoPopover({ title, body }: { title: string; body: string }) {
  return (
    <details data-info-popover className="relative flex">
      <summary
        className="list-none cursor-pointer text-foreground-muted/70 hover:text-foreground-muted inline-flex p-1 -m-1 rounded-md focus-visible:outline-2 focus-visible:outline-primary"
        aria-label={title}
        title={title}
      >
        <Icon icon={informationCircleOutline} className="w-5 h-5" />
      </summary>
      <div className="absolute left-0 top-full w-80 z-30 pt-2">
        <div className="card p-4 shadow-lg">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="text-sm mt-1 text-foreground-secondary">{body}</p>
        </div>
      </div>
    </details>
  );
}
