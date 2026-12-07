import { Option } from "effect";

import type { AvatarPerson } from "../../../../ui/avatar-person.js";
import type { SessionView } from "../../../event-page/flags.js";

const STACK_CAP = 4;

type Seat = "confirmed" | "none" | "waiting";

const seatOf = (session: SessionView): Seat => {
  if (session.userEnrolled) {
    return "confirmed";
  }

  return session.userWaiting ? "waiting" : "none";
};

const seatAfter = (choice: string, before: Seat): Seat => {
  if (choice === "enroll") {
    return "confirmed";
  }

  if (choice === "waitlist") {
    return "waiting";
  }

  return choice === "cancel" ? "none" : before;
};

const seats = (seat: Seat, wanted: Seat) => (seat === wanted ? 1 : 0);

export const withViewerSeat = (options: {
  readonly choice: string;
  readonly session: SessionView;
  readonly viewer: AvatarPerson;
}): SessionView => {
  const { choice, session, viewer } = options;
  const before = seatOf(session);
  const after = seatAfter(choice, before);

  const others = session.participants.filter(
    (person) => person.name !== viewer.name
  );

  return {
    ...session,
    enrolledCount: Math.max(
      0,
      session.enrolledCount -
        seats(before, "confirmed") +
        seats(after, "confirmed")
    ),
    participants:
      after === "confirmed" && others.length < STACK_CAP
        ? [...others, viewer]
        : others,
    roster: session.roster.pipe(
      Option.map((entries) => [
        ...entries.filter((entry) => entry.person.name !== viewer.name),
        ...(after === "none"
          ? []
          : [{ createdLabel: "", person: viewer, status: after }]),
      ])
    ),
    userEnrolled: after === "confirmed",
    userWaiting: after === "waiting",
    waitingCount: Math.max(
      0,
      session.waitingCount - seats(before, "waiting") + seats(after, "waiting")
    ),
  };
};
