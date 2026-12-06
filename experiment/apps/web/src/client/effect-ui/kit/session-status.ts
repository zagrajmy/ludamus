import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import type { SessionStatusValue } from "../../panel/schemas.js";

const pill =
  "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium";

const looks: Readonly<Record<SessionStatusValue, string>> = {
  accepted: "bg-success-bg text-success-text",
  on_hold: "bg-bg-tertiary text-foreground-muted",
  pending: "bg-warning-bg text-warning-text",
  rejected: "bg-danger-bg text-danger-text",
};

const labels = (
  t: Translator
): Readonly<Record<SessionStatusValue, string>> => ({
  accepted: t.t("Accepted"),
  on_hold: t.t("On hold"),
  pending: t.t("Pending"),
  rejected: t.t("Rejected"),
});

export const StatusBadge = <M>(
  h: Html.H<M>,
  options: Readonly<{
    isScheduled: boolean;
    status: SessionStatusValue;
    t: Translator;
  }>
) =>
  options.status === "accepted" && options.isScheduled
    ? h.span
        .class(`${pill} bg-info-bg text-info-text`)
        .children(options.t.t("Scheduled"))
    : h.span
        .class(`${pill} ${looks[options.status]}`)
        .children(labels(options.t)[options.status]);
