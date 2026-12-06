import type { Session } from "./schedule";

/** Django's `_session_location.html`: the venue path, each filterable step a link to that filter. */
export function Location({ session, slug }: { session: Session; slug: string }) {
  const last = session.crumbs.length - 1;
  return (
    <span className="flex min-w-0 items-baseline" title={session.path}>
      {session.crumbs.map((crumb, index) => {
        const shrink = index === last ? "min-w-0" : "min-w-[3ch] shrink-[100000]";
        return (
          <span key={`${index}-${crumb.name}`} className="contents">
            {index > 0 && (
              <span aria-hidden="true" className="shrink-0 whitespace-pre">
                {" > "}
              </span>
            )}
            {crumb.filter === null ? (
              <span className={`truncate ${shrink}`}>{crumb.name}</span>
            ) : (
              <a
                href={`/event/${slug}/?space=${crumb.filter}#schedule-region`}
                className={`pointer-events-auto truncate underline decoration-dotted underline-offset-4 hover:text-primary ${shrink}`}
              >
                {crumb.name}
              </a>
            )}
          </span>
        );
      })}
    </span>
  );
}
