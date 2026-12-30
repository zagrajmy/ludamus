import type { Session } from "./schedule";

import { useT } from "../../i18n";
import { Avatar } from "../Avatar";
import { GuildNotch } from "../GuildMark";

type People = Pick<Session, "host" | "hostAvatar" | "hostFlagged" | "guild" | "enrolled" | "faces">;

/** Who runs a session, and the first people signed up for it: one row of a card. */
export function CardPeople({ session }: { session: People }) {
  const { n } = useT();
  if (session.host === "" && session.enrolled === 0) {
    return null;
  }
  return (
    <div className="flex items-center gap-2.5 my-3.5 first:mt-0 min-w-0 flex-nowrap">
      {session.host !== "" && (
        <>
          <span className="shrink-0 relative" data-morph="avatar">
            <Avatar name={session.host} url={session.hostAvatar} flagged={session.hostFlagged} />
            <GuildNotch
              guild={session.guild}
              flagged={session.hostFlagged}
              ring="ring-2 ring-(--card-surface)"
            />
          </span>
          <span
            className="shrink-0 max-w-48 truncate text-base font-medium text-foreground-secondary"
            data-morph="host"
            data-ph-public=""
          >
            {session.host}
          </span>
        </>
      )}
      {session.enrolled > 0 && (
        <span
          className="shrink-0 flex justify-end grow -space-x-2"
          role="img"
          aria-label={n(
            "%(counter)s participant enrolled",
            "%(counter)s participants enrolled",
            session.enrolled,
          )}
        >
          {session.faces.map((face, index) => (
            <Avatar
              key={`${index}-${face.name}`}
              name={face.name}
              url={face.url}
              size="w-7 h-7"
              flagged={face.flagged}
            />
          ))}
        </span>
      )}
    </div>
  );
}
