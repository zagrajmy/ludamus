import "../css/app.css";
import { createInertiaApp } from "@inertiajs/react";

import { installCommandShortcut } from "./command-menu";
import { loadCatalog, type Locale } from "./i18n";
import { installNavProgress } from "./nav-progress";
import { noteEarlyLauncherClicks } from "./parley";
import { initPrologue } from "./prologue";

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
}

// The server bundle renders both languages, so it loads Polish up front; the browser only when it needs it.
await loadCatalog(import.meta.env.SSR ? "pl" : initialLocale());
if (!import.meta.env.SSR) initPrologue();

void createInertiaApp({
  serverHead: true,
  progress: {
    color: "#F53003",
  },
});
