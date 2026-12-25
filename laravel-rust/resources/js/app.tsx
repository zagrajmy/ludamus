import "../css/app.css";
import { createInertiaApp } from "@inertiajs/react";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";

import { installCommandShortcut } from "./command-menu";
import { trackCsrfToken } from "./csrf";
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
  // A translator can change html[lang] before hydration. Keep the server's locale
  // separate so choosing a catalog does not parse the whole Inertia page a second time.
  const locale = document.documentElement.dataset.appLocale;
  if (locale === "en" || locale === "pl") return locale;

  // Older HTML can still be open during a deployment.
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

// NOTE: only a browser with WebMCP (`document.modelContext`) loads the agent bridge; for
// everyone else it is not even downloaded.
if (!import.meta.env.SSR && "modelContext" in document) {
  void import("./tessera/agent").then(({ exposeToBrowserAgent }) => exposeToBrowserAgent());
}

void createInertiaApp({
  serverHead: true,
  progress: {
    color: "#F53003",
  },
  // Inertia's own setup, with what other scripts added to the page set aside (hydration.ts).
  setup({ el, App, props }) {
    trackCsrfToken(props.initialPage.props.csrfToken);
    const app = createElement(App, props);
    if (el === null) return app;
    if (el.hasAttribute("data-server-rendered")) {
      setAsideAddedNodes();
      const enterAgain = keepEnteredFields();
      // NOTE: hydrateRoot alone hydrates in slices and yields to other tasks between them; a
      // script that adds a node then makes React discard the page and draw it again, with
      // that node gone. Inside flushSync the hydration and the shell's layout effect that puts
      // the set-aside nodes back finish in this task.
      flushSync(() => hydrateRoot(el, app));
      enterAgain();
    } else {
      createRoot(el).render(app);
    }
    // NOTE: the page's `load` event comes before this script starts (assets.rs), so whoever
    // drives the page from outside, such as the e2e suite, waits for this instead.
    document.documentElement.setAttribute("data-app-ready", "");
    return app;
  },
});
