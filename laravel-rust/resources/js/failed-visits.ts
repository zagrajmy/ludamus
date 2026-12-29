import { router } from "@inertiajs/react";

import { pushFlash } from "./components/FlashRegion";
import { translator, type Locale } from "./i18n";

const SERVER_ERROR = 500;

let installed = false;

/**
 * A save the server failed on, or that never reached it, leaves the page and everything typed on
 * it alone and says so in a toast (Django's `htmx:responseError` and `htmx:sendError` in
 * flash.ts). Inertia's own answer is the server's error page over the form, or nothing at all.
 */
export function reportFailedVisits(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  let writes = false;
  const say = () => {
    const locale: Locale = document.documentElement.lang === "en" ? "en" : "pl";
    const { t } = translator(locale);
    pushFlash(
      "error",
      writes
        ? t("Something went wrong on our side and your change wasn't saved. Please try again.")
        : t("Something went wrong."),
    );
  };
  router.on("start", (event) => {
    writes = event.detail.visit.method !== "get";
  });
  router.on("httpException", (event) => {
    if (!writes || event.detail.response.status < SERVER_ERROR) return;
    event.preventDefault();
    say();
  });
  router.on("networkError", (event) => {
    event.preventDefault();
    say();
  });
}
