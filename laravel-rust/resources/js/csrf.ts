import { http, router } from "@inertiajs/react";

let token = "";

export const csrfToken = (): string => token;

let installed = false;

/** Keep the token of the page on screen, and send it with every request Inertia makes. */
export function trackCsrfToken(initial: unknown): void {
  if (typeof initial === "string") token = initial;
  if (installed || typeof window === "undefined") return;
  installed = true;
  router.on("navigate", (event) => {
    const next = event.detail.page.props.csrfToken;
    if (typeof next === "string") token = next;
  });
  http.onRequest((config) => ({
    ...config,
    headers: { ...config.headers, "X-CSRF-TOKEN": token },
  }));
}
