export type BenchStep =
  | Readonly<{
      kind: "click";
      role: string;
      name: string;
      exact?: boolean;
      pattern?: string;
      selects?: boolean;
    }>
  | Readonly<{ kind: "clickTitle"; title: string }>
  | Readonly<{ kind: "type"; role: string; name: string; text: string }>
  | Readonly<{ kind: "press"; key: string }>;

export type BenchPage = Readonly<{
  label: string;
  path: string;
  host?: string;
  authState?: string;
  steps: readonly BenchStep[];
}>;

const themeSteps: readonly BenchStep[] = [
  { kind: "clickTitle", title: "Dark theme" },
  { kind: "clickTitle", title: "Light theme" },
];

const eventSteps: readonly BenchStep[] = [
  { exact: true, kind: "click", name: "Filters", role: "button" },
  {
    kind: "type",
    name: "Search by name or text...",
    role: "textbox",
    text: "gra",
  },
  { key: "Control+a", kind: "press" },
  { key: "Backspace", kind: "press" },
  { exact: true, kind: "click", name: "Filters", role: "button" },
  { kind: "click", name: "Rooms", role: "tab", selects: true },
  {
    kind: "click",
    name: "Open details",
    pattern: "^Open details for ",
    role: "link",
  },
  { kind: "click", name: "Close", role: "button" },
  ...themeSteps,
];

export const benchPages: readonly BenchPage[] = [
  {
    host: "crew.localhost",
    label: "events feed (crew sphere root)",
    path: "/",
    steps: themeSteps,
  },
  {
    label: "landing (root sphere, anonymous)",
    path: "/",
    steps: themeSteps,
  },
  {
    label: "event page (3 sessions)",
    path: "/event/autumn-open/",
    steps: eventSteps,
  },
  {
    label: "event page (dense, 100+ sessions)",
    path: "/event/kapitularz-2025-anonymized/",
    steps: eventSteps,
  },
  {
    label: "proposal wizard entry",
    path: "/event/open-mic/session/propose/",
    steps: themeSteps,
  },
  { label: "about", path: "/about/", steps: themeSteps },
  {
    authState: ".auth-state-manager.json",
    label: "panel facilitators (manager)",
    path: "/panel/event/frostfire-con/facilitators/",
    steps: themeSteps,
  },
  {
    authState: ".auth-state.json",
    label: "event page (signed in)",
    path: "/event/enroll-states/",
    steps: eventSteps,
  },
];

export const pageUrl = (origin: string, page: BenchPage): string => {
  const url = new URL(origin);

  if (page.host !== undefined) {
    url.hostname = page.host;
  }

  return `${url.origin}${page.path}`;
};
