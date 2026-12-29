import "../css/app.css";
import { createInertiaApp } from "@inertiajs/react";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";

import { installCommandShortcut } from "./command-menu";
import { trackCsrfToken } from "./csrf";
import { reportFailedVisits } from "./failed-visits";
import { keepEnteredFields, setAsideAddedNodes } from "./hydration";
import { loadCatalog, type Locale } from "./i18n";
import { installNavProgress } from "./nav-progress";
import { noteEarlyLauncherClicks } from "./parley";
import { initPrologue } from "./prologue";
import { noteEarlySessionClicks } from "./session-early";

const initialLocale = (): Locale => {
  if (typeof document === "undefined") {
    return "pl";
  }
  const locale = document.documentElement.dataset.appLocale;
  if (locale === "en" || locale === "pl") return locale;

  const data = document.querySelector("script[data-page]")?.textContent ?? "{}";
  const page = JSON.parse(data) as { props?: { shell?: { locale?: Locale } } };
  return page.props?.shell?.locale ?? "pl";
};

if (!import.meta.env.SSR) {
  installCommandShortcut();
  installNavProgress();
  noteEarlyLauncherClicks();
  noteEarlySessionClicks();
}

await loadCatalog(import.meta.env.SSR ? "pl" : initialLocale());
if (!import.meta.env.SSR && initPrologue()) await new Promise<never>(() => {});

if (!import.meta.env.SSR && "modelContext" in document) {
  void import("./tessera/agent").then(({ exposeToBrowserAgent }) => exposeToBrowserAgent());
}

void createInertiaApp({
  serverHead: true,
  progress: {
    color: "#F53003",
  },
  setup({ el, App, props }) {
    trackCsrfToken(props.initialPage.props.csrfToken);
    reportFailedVisits();
    const app = createElement(App, props);
    if (el === null) return app;
    if (el.hasAttribute("data-server-rendered")) {
      setAsideAddedNodes();
      const enterAgain = keepEnteredFields();
      flushSync(() => hydrateRoot(el, app));
      enterAgain();
    } else {
      createRoot(el).render(app);
    }
    document.documentElement.setAttribute("data-app-ready", "");
    return app;
  },
});
