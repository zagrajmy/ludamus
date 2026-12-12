import { usePage } from "@inertiajs/react";
import { useEffect, useState } from "react";

import { useT } from "../i18n";
import { Icon } from "./Icon";
import { checkCircleOutline, exclamationTriangleOutline, xMarkOutline } from "./icons";

type Flash = { success?: string; warning?: string; error?: string };

const ALERT_CLASS = {
  error: "alert-danger",
  warning: "alert-warning",
  success: "alert-success",
} as const;

/** Django's flash region: a success fades on its own, an error stays until dismissed. */
export function FlashRegion() {
  const { t } = useT();
  const flash = usePage().flash as Flash;
  const [shown, setShown] = useState<Flash>(flash);
  useEffect(() => setShown(flash), [flash]);
  const entries = (["error", "warning", "success"] as const).filter((level) => shown[level]);
  return (
    <div className="flash-region" role="region" aria-live="polite" aria-label={t("Notifications")}>
      {entries.map((level) => (
        <div
          key={level}
          className={`alert backdrop-blur-lg flex items-center ${ALERT_CLASS[level]}`}
          role={level === "error" ? "alert" : "status"}
        >
          <Icon
            icon={level === "success" ? checkCircleOutline : exclamationTriangleOutline}
            className="w-5 h-5 mr-3 shrink-0"
          />
          <span className="text-sm">{shown[level]}</span>
          <button
            type="button"
            className="ml-auto pl-3 shrink-0 opacity-70 hover:opacity-100 transition-opacity cursor-pointer"
            aria-label={t("Dismiss")}
            onClick={() => setShown((current) => ({ ...current, [level]: undefined }))}
          >
            <Icon icon={xMarkOutline} className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
