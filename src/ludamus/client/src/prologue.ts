import type posthogClient from "posthog-js/dist/module.full.no-external";

import { PrivacyController, type PrivacyState } from "./privacy-controller";
import { attempt } from "./attempt";
import { isRecord, isText, type Json } from "./json";

let posthog: typeof posthogClient | undefined;

type PosthogServerConfig = {
  api_key: string;
  environment: string;
  host: string;
  privacy_revision: string;
  redaction_rules: [string, string][];
  user_id: string;
};

const readServerConfig = () => {
  const el = document.getElementById("posthog-config");
  if (!el?.textContent) return null;
  try {
    const config: PosthogServerConfig = JSON.parse(el.textContent);
    return config;
  } catch {
    return null;
  }
};

const syncIdentity = (client: typeof posthogClient, userId: string | null) => {
  if (client.get_distinct_id() === userId) return;
  if (client._isIdentified()) client.reset();
  if (userId !== null) client.identify(userId);
};

type Rule = { pattern: RegExp; replacement: string };

const FLOOR_SOURCE = "/(?![0-9a-f]{56,}(?=[/?#]|$))[A-Za-z0-9_-]{56,}(?=[/?#]|$)";
const FLOOR: Rule = { pattern: new RegExp(FLOOR_SOURCE, "g"), replacement: "/:token" };
const CARRIES_TOKEN = new RegExp(FLOOR_SOURCE);

const compileRules = (patterns: [string, string][]) => {
  try {
    return patterns.map(([source, replacement]) => ({
      pattern: new RegExp(source, "g"),
      replacement,
    }));
  } catch {
    return [FLOOR];
  }
};

const scrubText = (rules: Rule[], text: string) => {
  let scrubbed = text;
  for (const { pattern, replacement } of rules) {
    scrubbed = scrubbed.replace(pattern, replacement);
  }
  return scrubbed;
};

const mergeRenames = <T extends object>(node: T, renames: [string, string][]) => {
  const held = new Map<string, Json>(Object.entries(node));
  for (const [key, scrubbedKey] of renames) {
    const existing = held.get(scrubbedKey);
    const value = held.get(key);
    const merged =
      Array.isArray(existing) && Array.isArray(value) ? [...existing, ...value] : value;
    held.set(scrubbedKey, merged);
    held.delete(key);
    Reflect.set(node, scrubbedKey, merged);
    Reflect.deleteProperty(node, key);
  }
};

const scrubInPlace = <T extends object>(rules: Rule[], node: T, seen: WeakSet<object>) => {
  if (seen.has(node)) return;
  seen.add(node);
  const entries: [string, Json][] = Object.entries(node);
  const renames: [string, string][] = [];
  for (const [key, value] of entries) {
    if (isText(value)) Reflect.set(node, key, scrubText(rules, value));
    else if (isRecord(value)) scrubInPlace(rules, value, seen);
    const scrubbedKey = scrubText(rules, key);
    if (scrubbedKey !== key) renames.push([key, scrubbedKey]);
  }
  if (renames.length > 0) mergeRenames(node, renames);
};

const scrubSnapshot = (rules: Rule[], snapshot: Json) => {
  if (!Array.isArray(snapshot)) return;
  for (const entry of snapshot) {
    if (!isRecord(entry) || !isRecord(entry.data)) continue;
    const { data } = entry;
    const { href, payload } = data;
    if (isText(href)) data.href = scrubText(rules, href);
    if (isRecord(payload)) {
      scrubInPlace(rules, payload, new WeakSet());
    }
  }
};

const initPosthog = async (config: PosthogServerConfig, canCapture: () => boolean) => {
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
      const snapshot = event.properties["$snapshot_data"];
      Reflect.deleteProperty(event.properties, "$snapshot_data");
      attempt(() => scrubInPlace(rules, event, new WeakSet()));
      let carriesToken: boolean;
      try {
        carriesToken = CARRIES_TOKEN.test(JSON.stringify(event));
      } catch {
        carriesToken = true;
      }
      if (snapshot !== undefined) {
        event.properties["$snapshot_data"] = snapshot;
        attempt(() => scrubSnapshot(rules, snapshot));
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

const renderConsentState = (state: PrivacyState) => {
  const consent = state === "ineligible" ? "declined" : state;
  for (const el of document.querySelectorAll<HTMLElement>("[data-consent-state]")) {
    const { labelAccepted = "", labelDeclined = "", labelUnset = "" } = el.dataset;
    el.textContent =
      consent === "accepted" ? labelAccepted : consent === "declined" ? labelDeclined : labelUnset;
  }
};

const startCapture = async (config: PosthogServerConfig, canCapture: () => boolean) => {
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

const stopCapture = () => {
  if (!posthog?.__loaded) return;
  posthog.stopSessionRecording();
  syncIdentity(posthog, null);
  posthog.opt_out_capturing();
};

const isTrackingKey = (name: string) =>
  name.startsWith("ph_") || name.startsWith("__ph_opt_in_out_");

const cookieDomains = () => {
  const parts = location.hostname.split(".");
  return parts.slice(0, -1).map((_, i) => parts.slice(i).join("."));
};

const expireCookie = (name: string, domain?: string) => {
  const scope = domain === undefined ? "" : `; domain=${domain}`;
  // oxlint-disable-next-line unicorn/no-document-cookie
  document.cookie = `${name}=; path=/; max-age=0${scope}`;
};

const clearTrackingStorage = async () => {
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

const init = () => {
  const config = readServerConfig();
  const banner = document.getElementById("consent-banner");
  const openers = document.querySelectorAll<HTMLElement>("[data-consent-reopen]");
  const privacy = new PrivacyController({
    clear: clearTrackingStorage,
    render: (state) => {
      renderConsentState(state);
      if (banner instanceof HTMLElement) banner.hidden = state !== null;
      for (const opener of openers) opener.hidden = state === "ineligible";
    },
    revision: config?.privacy_revision ?? null,
    start: async () => {
      if (config) await startCapture(config, privacy.canCapture);
    },
    stop: stopCapture,
  });
  privacy.init();
  if (!(banner instanceof HTMLElement)) return;

  for (const button of banner.querySelectorAll<HTMLButtonElement>("[data-consent-choice]")) {
    button.addEventListener("click", () => {
      const { consentChoice } = button.dataset;
      if (consentChoice !== "accepted" && consentChoice !== "declined") return;
      privacy.choose(consentChoice);
      banner.hidden = true;
    });
  }

  for (const opener of openers) {
    opener.addEventListener("click", () => {
      banner.hidden = false;
      banner.querySelector<HTMLButtonElement>("[data-consent-choice]")?.focus();
    });
  }
};

init();
