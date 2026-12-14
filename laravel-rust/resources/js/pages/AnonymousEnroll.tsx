import type { AnonymousSession } from "../generated/AnonymousSession";
import type { HeldSeat } from "../generated/HeldSeat";

import { CsrfField } from "../components/CsrfField";
import { Icon } from "../components/Icon";
import {
  arrowLeftMini,
  calendarDaysMini,
  cog6ToothMini,
  userMinusMini,
  userPlusMini,
} from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

type Props = {
  shell: ShellProps;
  session: AnonymousSession;
  eventSlug: string;
  code: string;
  userName: string;
  needsName: boolean;
  held: HeldSeat | null;
};

const label = "font-semibold text-foreground-secondary text-sm";

/** Django's `anonymous_enroll.html`: one session, the visitor's code, and its one action. */
export default function AnonymousEnroll({
  shell,
  session,
  eventSlug,
  code,
  userName,
  needsName,
  held,
}: Props) {
  const { t, tc } = translator(shell.locale);
  const enrolled = held !== null;
  return (
    <Shell shell={shell}>
      <h1 className="text-2xl sm:text-3xl font-bold text-foreground mb-2">
        {t("Anonymous Enrollment")}
      </h1>
      <p className="text-foreground-secondary mb-6">
        {t("Enroll anonymously in")} {session.title}
      </p>
      <div className="max-w-3xl mx-auto w-full">
        <div className="mb-4">
          <h2 className="font-semibold mb-1">{t("Your Anonymous Code")}</h2>
          <p className="text-2xl font-semibold">{code}</p>
          <p className="text-sm text-foreground-muted">
            {t("Save this code to manage your enrollment later")}
          </p>
        </div>
        <div className="card mb-4">
          <div className="card-header bg-primary text-white flex items-center gap-2">
            <Icon icon={calendarDaysMini} className="w-5 h-5" />
            <h3 className="font-semibold mb-0">{session.title}</h3>
          </div>
          <div className="card-body">
            <dl className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <dt className={label}>{tc("session host", "Leads")}</dt>
                <dd className="mb-3">{session.facilitatorName}</dd>
                <dt className={label}>
                  {session.useParticipantsLabel
                    ? tc("session roster taking part", "Participants")
                    : tc("session roster playing", "Participants")}
                </dt>
                <dd className="mb-3">
                  {session.enrolled}/{session.limit}
                  {session.waiting > 0 && ` (+${session.waiting} ${t("waiting")})`}
                </dd>
              </div>
              <div>
                <dt className={label}>{t("Time")}</dt>
                <dd className="mb-3">
                  {session.day}
                  <br />
                  <small className="text-foreground-muted">{session.hours}</small>
                </dd>
                {session.spaceName !== null && (
                  <>
                    <dt className={label}>{t("Space")}</dt>
                    <dd className="mb-3">{session.spaceName}</dd>
                  </>
                )}
                {session.minAge > 0 && (
                  <>
                    <dt className={label}>{t("Minimum Age")}</dt>
                    <dd className="mb-3">
                      <span className="inline-flex items-center rounded-full bg-info/10 text-info px-2.5 py-0.5 text-xs font-medium">
                        {session.minAge}+ {t("years")}
                      </span>
                    </dd>
                  </>
                )}
              </div>
            </dl>
            {session.description !== "" && (
              <div className="mt-3">
                <h4 className={label}>{t("Description")}</h4>
                <p>{session.description}</p>
              </div>
            )}
          </div>
        </div>
        <div className="card">
          <div
            className={`card-header text-white flex items-center gap-2 ${enrolled ? "bg-warning" : "bg-success"}`}
          >
            <Icon icon={enrolled ? cog6ToothMini : userPlusMini} className="w-5 h-5" />
            <h3 className="font-semibold mb-0">
              {enrolled ? t("Manage Enrollment") : t("Enroll in Session")}
            </h3>
          </div>
          <div className="card-body">
            <form method="post">
              <CsrfField />
              {enrolled ? (
                <p className="text-sm">
                  <strong>{userName}</strong> {t("is already enrolled in this session.")}
                  {held === "waiting" && (
                    <span className="block mt-1 text-foreground-muted">
                      {t("Status: On waiting list")}
                    </span>
                  )}
                </p>
              ) : (
                needsName && (
                  <>
                    <p className="text-sm text-foreground-muted mb-3">
                      {t("Please provide your name to complete the enrollment.")}
                    </p>
                    <div className="max-w-md mb-4">
                      <label htmlFor="name" className="block text-sm font-medium mb-1">
                        {t("Name")} <span className="text-danger">*</span>
                      </label>
                      <input
                        id="name"
                        name="name"
                        type="text"
                        required
                        defaultValue={userName}
                        aria-describedby="name-help"
                        className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground placeholder:text-foreground-muted"
                      />
                      <p id="name-help" className="mt-1 text-xs text-foreground-muted">
                        {t(
                          "Your public display name that others will see. This can be a nickname and does not need to be your legal name.",
                        )}
                      </p>
                    </div>
                  </>
                )
              )}
              <div className="flex flex-col sm:flex-row justify-end gap-2 mt-4">
                <a href={`/event/${eventSlug}/`} className="btn btn-secondary">
                  <Icon icon={arrowLeftMini} className="w-4 h-4" />
                  {t("Back to Event")}
                </a>
                {enrolled ? (
                  <button type="submit" name="action" value="cancel" className="btn btn-danger">
                    <Icon icon={userMinusMini} className="w-4 h-4" />
                    {t("Cancel Enrollment")}
                  </button>
                ) : (
                  <button type="submit" name="action" value="enroll" className="btn btn-primary">
                    <Icon icon={userPlusMini} className="w-4 h-4" />
                    {needsName ? t("Complete Enrollment") : t("Enroll Now")}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>
    </Shell>
  );
}
