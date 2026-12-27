import type posthogClient from "posthog-js/dist/module.full.no-external";

import { useSyncExternalStore } from "react";

import type { PosthogConfig } from "./generated/PosthogConfig";

import { PrivacyController, type PrivacyState } from "./privacy-controller";

let posthog: typeof posthogClient | undefined;

const readServerConfig = (): PosthogConfig | null => {
  const el = document.getElementById("posthog-config");
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as PosthogConfig;
  } catch {
    return null;
  }
};

const syncIdentity = (client: typeof posthogClient, userId: string | null): void => {
  if (client.get_distinct_id() === userId) return;
  if (client._isIdentified()) client.reset();
  if (userId !== null) client.identify(userId);
};

type Rule = { pattern: RegExp; replacement: string };

const FLOOR_SOURCE = "/(?![0-9a-f]{56,}(?=[/?#]|$))[A-Za-z0-9_-]{56,}(?=[/?#]|$)";
const FLOOR: Rule = { pattern: new RegExp(FLOOR_SOURCE, "g"), replacement: "/:token" };
const CARRIES_TOKEN = new RegExp(FLOOR_SOURCE);

const compileRules = (patterns: [string, string][]): Rule[] => {
  try {
    return patterns.map(([source, replacement]) => ({
      pattern: new RegExp(source, "g"),
      replacement,
    }));
  } catch {
    return [FLOOR];
  }
};

const scrubText = (rules: Rule[], text: string): string => {
  let scrubbed = text;
  for (const { pattern, replacement } of rules) {
    scrubbed = scrubbed.replace(pattern, replacement);
  }
  return scrubbed;
};

const isArray = (value: unknown): value is unknown[] => Array.isArray(value);

const scrubInPlace = (rules: Rule[], node: object, seen: WeakSet<object>): void => {
  if (seen.has(node)) return;
  seen.add(node);
  const record = node as Record<string, unknown>;
  const renames: [string, string][] = [];
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string") {
      record[key] = scrubText(rules, value);
    } else if (value !== null && typeof value === "object") {
      scrubInPlace(rules, value, seen);
    }
    const scrubbedKey = scrubText(rules, key);
    if (scrubbedKey !== key) renames.push([key, scrubbedKey]);
  }
  for (const [key, scrubbedKey] of renames) {
    const existing = record[scrubbedKey];
    const value = record[key];
    record[scrubbedKey] =
      Object.hasOwn(record, scrubbedKey) && isArray(existing) && isArray(value)
        ? [...existing, ...value]
        : value;
    Reflect.deleteProperty(record, key);
  }
};

const scrubSnapshot = (rules: Rule[], properties: Record<string, unknown>): void => {
  const snapshot = properties["$snapshot_data"];
  if (!Array.isArray(snapshot)) return;
  for (const entry of snapshot) {
    if (entry === null || typeof entry !== "object") continue;
    const { data } = entry as { data?: unknown };
    if (data === null || typeof data !== "object") continue;
    const record = data as Record<string, unknown>;
    const { href, payload } = record;
    if (typeof href === "string") {
      record["href"] = scrubText(rules, href);
    }
    if (payload !== null && typeof payload === "object") {
      scrubInPlace(rules, payload, new WeakSet());
    }
  }
};

const initPosthog = async (config: PosthogConfig, canCapture: () => boolean): Promise<void> => {
  if (!canCapture()) return;
  if (!posthog) {
    const client = await import("posthog-js/dist/module.full.no-external");
    posthog = client.default;
  }
  if (!canCapture()) return;
  const rules = compileRules(config.redaction_rules);
  posthog.init(config.api_key, {
    api_host: config.host,
    before_send: (event) => {
      if (!canCapture()) return null;
      if (!event) return event;
      event.properties.environment = config.environment;
      const snapshot: unknown = event.properties["$snapshot_data"];
      Reflect.deleteProperty(event.properties, "$snapshot_data");
      try {
        scrubInPlace(rules, event, new WeakSet());
      } catch {}
      let carriesToken = false;
      try {
        carriesToken = CARRIES_TOKEN.test(JSON.stringify(event));
      } catch {
        carriesToken = true;
      }
      if (snapshot !== undefined) {
        event.properties["$snapshot_data"] = snapshot;
        try {
          scrubSnapshot(rules, event.properties);
        } catch {}
      }
      return carriesToken ? null : event;
    },
    capture_exceptions: true,
    defaults: "2025-05-24",
    disable_external_dependency_loading: true,
    disable_surveys: true,
    persistence: "localStorage+cookie",
    session_recording: {
      blockSelector: "[data-ph-no-capture], [data-ph-block]",
      maskAllInputs: true,
      maskInputFn: (text: string, element?: HTMLElement) =>
        element && "phUnmask" in element.dataset ? text : "*".repeat(text.length),
      maskTextSelector: "[data-ph-mask]",
      slimDOMOptions: { headMetaSocial: true },
    },
  });
  syncIdentity(posthog, config.user_id);
};

const startCapture = async (config: PosthogConfig, canCapture: () => boolean): Promise<void> => {
  if (!canCapture()) return;
  if (!posthog?.__loaded) {
    await initPosthog(config, canCapture);
    return;
  }
  posthog.set_config({ persistence: "localStorage+cookie" });
  posthog.opt_in_capturing();
  posthog.startSessionRecording();
  syncIdentity(posthog, config.user_id);
};

const stopCapture = (): void => {
  if (!posthog?.__loaded) return;
  posthog.stopSessionRecording();
  syncIdentity(posthog, null);
  posthog.opt_out_capturing();
};

const isTrackingKey = (name: string): boolean =>
  name.startsWith("ph_") || name.startsWith("__ph_opt_in_out_");

const cookieDomains = (): string[] => {
  const parts = location.hostname.split(".");
  return parts.slice(0, -1).map((_, i) => parts.slice(i).join("."));
};

const expireCookie = (name: string, domain?: string): void => {
  const scope = domain === undefined ? "" : `; domain=${domain}`;
  // oxlint-disable-next-line unicorn/no-document-cookie
  document.cookie = `${name}=; path=/; max-age=0${scope}`;
};

const clearTrackingStorage = async (): Promise<void> => {
  for (const key of Object.keys(localStorage)) {
    if (isTrackingKey(key)) localStorage.removeItem(key);
  }
  if (!globalThis.cookieStore) {
    for (const pair of document.cookie.split(";")) {
      const name = pair.split("=")[0]?.trim() ?? "";
      if (!isTrackingKey(name)) continue;
      expireCookie(name);
      for (const domain of cookieDomains()) expireCookie(name, domain);
    }
    return;
  }
  for (const { name } of await globalThis.cookieStore.getAll()) {
    if (!name || !isTrackingKey(name)) continue;
    await globalThis.cookieStore.delete(name);
    for (const domain of cookieDomains()) {
      await globalThis.cookieStore.delete({ domain, name, path: "/" }).catch(() => null);
    }
  }
};

type ConsentView = { state: PrivacyState | undefined; bannerHidden: boolean };

let view: ConsentView = { state: undefined, bannerHidden: true };
let privacy: PrivacyController | undefined;
const listeners = new Set<() => void>();

const publish = (next: Partial<ConsentView>): void => {
  view = { ...view, ...next };
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const serverView: ConsentView = view;

/** The stored choice and whether the banner shows; `undefined` until the browser has read it. */
export const useConsent = (): ConsentView =>
  useSyncExternalStore(
    subscribe,
    () => view,
    () => serverView,
  );

export const chooseConsent = (choice: "accepted" | "declined"): void => {
  privacy?.choose(choice);
  publish({ bannerHidden: true });
};

export const reopenConsent = (): void => {
  publish({ bannerHidden: false });
  globalThis.requestAnimationFrame(() => {
    document.querySelector<HTMLButtonElement>("#consent-banner [data-consent-choice]")?.focus();
  });
};

/**
 * Runs once per page load, on every page, as Django's `base.html` loads `prologue.ts`. Returns
 * whether the controller reloads this document as it starts (a consent newer than the page's
 * privacy revision); the caller then leaves the app unbooted, so nothing else navigates first.
 */
export const initPrologue = (): boolean => {
  if (privacy) return false;
  const config = readServerConfig();
  const controller = new PrivacyController({
    clear: clearTrackingStorage,
    render: (state) => publish({ state, bannerHidden: state !== null }),
    revision: config?.privacy_revision ?? null,
    start: async () => {
      if (config) await startCapture(config, controller.canCapture);
    },
    stop: stopCapture,
  });
  privacy = controller;
  let reloading = false;
  const noteReload = (event: NavigateEvent) => {
    if (event.navigationType === "reload") reloading = true;
  };
  globalThis.navigation?.addEventListener("navigate", noteReload);
  controller.init();
  globalThis.navigation?.removeEventListener("navigate", noteReload);
  return reloading;
};
