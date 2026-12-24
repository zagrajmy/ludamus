import { Link } from "@inertiajs/react";

const crumb =
  "underline underline-offset-3 decoration-foreground-muted/50 hover:text-foreground hover:decoration-foreground/50";

/** Django's `panel/parts/header-crumbs.html`: the header subtitle as the trail back, the
 * event first and then the list this page came from. */
export function HeaderCrumbs({
  event,
  back,
  backLabel,
}: {
  event: { name: string; slug: string };
  back: string;
  backLabel: string;
}) {
  return (
    <>
      <Link href={`/panel/event/${event.slug}/`} className={crumb}>
        {event.name}
      </Link>{" "}
      <span aria-hidden="true">·</span>{" "}
      <Link href={back} className={crumb}>
        {backLabel}
      </Link>
    </>
  );
}
