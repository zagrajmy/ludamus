import type { SubmitEnrollmentsInput } from "@zagrajmy/core/enrollment/api";
import type {
  EnrollmentNotice,
  RefusalDestination,
} from "@zagrajmy/core/enrollment/refusals";
import { Effect, Match } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { noticeText } from "../../enroll-page/notices.js";
import { Backend } from "../../rpc.js";
import { here, leave } from "../panel/leave.js";

const LOGIN_PATH = "/crowd/auth0/do/login";

const destinationHref = (
  options: Readonly<{
    destination: RefusalDestination;
    eventSlug: string;
  }>
) =>
  Match.value(options.destination).pipe(
    Match.when("event", () => `/event/${options.eventSlug}/`),
    Match.when("index", () => "/"),
    Match.orElse(here)
  );

export const submitEnrollment = (
  options: Readonly<{
    eventSlug: string;
    input: SubmitEnrollmentsInput;
    translator: Translator;
  }>
) => {
  const { translator } = options;

  const flashOf = (notices: readonly EnrollmentNotice[]) =>
    notices.map((notice) => ({
      level: notice.level,
      text: noticeText(notice, translator),
    }));

  return Effect.gen(function* submitOnServer() {
    const backend = yield* Backend;

    yield* backend.submitEnrollments(options.input).pipe(
      Effect.flatMap((done) =>
        leave({
          href: `/event/${done.eventSlug}/`,
          notes: flashOf(done.notices),
        })
      ),
      Effect.catchTag("EnrollmentRefused", (refused) =>
        leave({
          href: destinationHref({
            destination: refused.destination,
            eventSlug: refused.eventSlug ?? options.eventSlug,
          }),
          notes: flashOf(refused.notices),
        })
      ),
      Effect.catchTag(["LoginRequired", "SignInRequired"], () =>
        leave({
          href: `${LOGIN_PATH}?next=${encodeURIComponent(here())}`,
          notes: [],
        })
      ),
      Effect.catch(() =>
        leave({
          href: here(),
          notes: [{ level: "error", text: translator.t("Session not found.") }],
        })
      )
    );
  }).pipe(Effect.provide(Backend.layer));
};
