import { Icon, type IconData } from "../components/Icon";

/** Django's `{% tessera_link_tile %}`: a link drawn as a tile, with a title, a line of help and an icon. */
export function LinkTile({
  idPrefix,
  href,
  title,
  description,
  icon,
}: {
  idPrefix: string;
  href: string;
  title: string;
  description: string;
  icon: IconData;
}) {
  return (
    <a
      href={href}
      aria-labelledby={`${idPrefix}-title`}
      aria-describedby={`${idPrefix}-description`}
      className="group flex flex-col gap-2 rounded-xl border border-border bg-bg-secondary p-5 text-left transition-colors duration-150 hover:border-primary hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <span className="flex items-center justify-between gap-3">
        <span
          id={`${idPrefix}-title`}
          className="text-lg font-semibold text-foreground text-box-trim-both"
        >
          {title}
        </span>
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-proposal-surface text-foreground-secondary ring-1 ring-inset ring-border transition-colors duration-150 group-hover:bg-primary-light group-hover:text-primary group-hover:ring-primary/30 group-focus-visible:bg-primary-light group-focus-visible:text-primary group-focus-visible:ring-primary/30">
          <Icon icon={icon} className="size-5" />
        </span>
      </span>
      <span
        id={`${idPrefix}-description`}
        className="text-sm text-foreground-secondary text-pretty"
      >
        {description}
      </span>
    </a>
  );
}
