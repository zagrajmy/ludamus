import { Icon } from "../components/Icon";
import { lockClosedMini } from "../components/icons";
import { useT } from "../i18n";

/** Django's `components/icon-eye.html`. */
export function EyeIcon({ className = "w-3 h-3" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path d="M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M.664 10.59a1.651 1.651 0 010-1.186A10.004 10.004 0 0110 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0110 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 11-8 0 4 4 0 018 0z"
      />
    </svg>
  );
}

/** Django's `components/icon-lock-closed.html`. */
function LockIcon({ className = "w-3 h-3" }: { className?: string }) {
  return <Icon icon={lockClosedMini} className={className} />;
}

/** Django's `components/visibility-icon.html`: an eye for public answers, a lock for the rest. */
export function VisibilityIcon({ isPublic }: { isPublic: boolean }) {
  const { t } = useT();
  return isPublic ? (
    <span className="ml-1 inline-flex align-middle text-success" title={t("Shown publicly")}>
      <EyeIcon />
      <span className="sr-only">{t("public")}</span>
    </span>
  ) : (
    <span
      className="ml-1 inline-flex align-middle text-foreground-muted"
      title={t("Visible to organizers only")}
    >
      <LockIcon />
      <span className="sr-only">{t("organizers only")}</span>
    </span>
  );
}

/** Django's `components/visibility-badge.html`: a field's audience as a pill beside its name. */
export function VisibilityBadge({ isPublic }: { isPublic: boolean }) {
  const { t } = useT();
  return isPublic ? (
    <span className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-success-bg text-success-text">
      <EyeIcon />
      {t("public")}
    </span>
  ) : (
    <span className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-bg-tertiary text-foreground-muted">
      <LockIcon />
      {t("organizers only")}
    </span>
  );
}

/** Django's `components/visibility-header.html`: who reads the answers below it. */
export function VisibilityHeader({
  isPublic,
  first = false,
}: {
  isPublic: boolean;
  first?: boolean;
}) {
  const { t } = useT();
  return (
    <div
      className={`flex items-center gap-2 text-xs font-medium mb-2 ${first ? "" : "mt-4"} ${isPublic ? "text-success-text" : "text-foreground-muted"}`}
    >
      {isPublic ? <EyeIcon className="w-3.5 h-3.5" /> : <LockIcon className="w-3.5 h-3.5" />}
      {isPublic ? t("Public information") : t("For organizers")}
    </div>
  );
}

/** Django's `components/visibility-legend.html`: what the two audience colours mean. */
export function VisibilityLegend() {
  const { t } = useT();
  return (
    <div className="flex items-center gap-4 text-xs text-foreground-muted px-3 py-2 rounded-lg bg-bg-tertiary mb-5 flex-wrap">
      <span className="flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full bg-success" />
        {t("Shown publicly")}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full bg-foreground-muted" />
        {t("Visible to organizers only")}
      </span>
    </div>
  );
}
