import "../css/app.css";
import { createInertiaApp } from "@inertiajs/react";
import { createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";

import { installCommandShortcut } from "./command-menu";
import { setAsideAddedNodes } from "./hydration";
import { loadCatalog, type Locale } from "./i18n";
import { installNavProgress } from "./nav-progress";
import { noteEarlyLauncherClicks } from "./parley";
import { initPrologue } from "./prologue";
import { noteEarlySessionClicks } from "./session-early";

const initialLocale = (): Locale => {
  if (typeof document === "undefined") {
    return "pl";
  }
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

// The server bundle renders both languages, so it loads Polish up front; the browser only when it needs it.
await loadCatalog(import.meta.env.SSR ? "pl" : initialLocale());
// NOTE: the Inertia plugin finds `createInertiaApp` only as a top-level statement, so a page the
// prologue reloads holds the module here instead: booting would navigate before the reload.
if (!import.meta.env.SSR && initPrologue()) await new Promise<never>(() => {});

void createInertiaApp({
  serverHead: true,
  progress: {
    color: "#F53003",
  },
  // Inertia's own setup, with what other scripts added to the page set aside (hydration.ts).
  setup({ el, App, props }) {
    const app = createElement(App, props);
    if (el === null) return app;
    if (el.hasAttribute("data-server-rendered")) {
      setAsideAddedNodes();
      hydrateRoot(el, app);
    } else {
      createRoot(el).render(app);
    }
    return app;
  },
});
