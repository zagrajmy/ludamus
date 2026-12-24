import "../css/app.css";
import { forgetOutboxes } from "@client/parley/outbox-store";
import { createInertiaApp } from "@inertiajs/react";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";

import type { ShellProps } from "./generated/ShellProps";

import { installCommandShortcut } from "./command-menu";
import { trackCsrfToken } from "./csrf";
import { keepEnteredFields, setAsideAddedNodes } from "./hydration";
import { loadCatalog } from "./i18n";
import { installNavProgress } from "./nav-progress";
import { noteEarlyLauncherClicks } from "./parley";
import { initPrologue } from "./prologue";
import { noteEarlySessionClicks } from "./session-early";

const initialShell = (): Partial<ShellProps> => {
  if (typeof document === "undefined") {
    return {};
  }
  const data = document.querySelector("script[data-page]")?.textContent ?? "{}";
  const page = JSON.parse(data) as { props?: { shell?: Partial<ShellProps> } };
  return page.props?.shell ?? {};
};

const shell = initialShell();

if (!import.meta.env.SSR) {
  installCommandShortcut();
  installNavProgress();
  noteEarlyLauncherClicks();
  noteEarlySessionClicks();
  // Django's `parley-signed-out.ts`: a logout leaves no unsent chat message for whoever uses this
  // browser next. NOTE: a page without a shell says nothing of who is signed in, so it clears none.
  if (shell.viewer === null) forgetOutboxes(null);
}

// The server bundle renders both languages, so it loads Polish up front; the browser only when it needs it.
await loadCatalog(import.meta.env.SSR ? "pl" : (shell.locale ?? "pl"));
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
    return app;
  },
});
