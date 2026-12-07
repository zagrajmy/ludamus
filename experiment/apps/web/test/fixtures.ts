import { Option } from "effect";

import type { ShellFlags, ShellViewer } from "../src/client/shell/flags.js";

export const shellFlags = (
  overrides: Partial<ShellFlags> = {}
): ShellFlags => ({
  analyticsEnabled: false,
  flashes: [],
  isRootSphere: false,
  links: {
    about: "http://localhost:8000/about/",
    board: Option.none(),
    brand: "/brand/",
    dashboard: "http://localhost:8000/dashboard/",
    home: "http://localhost:8000/",
    login: "/crowd/auth0/do/login?next=http%3A%2F%2Fcrew.localhost%3A8000%2F",
    logout: "/crowd/auth0/do/logout",
    panel: Option.none(),
    profile: "/crowd/profile/",
    sphere: "http://crew.localhost:8000/",
  },
  locale: "en",
  notifications: Option.none(),
  requestUrl: "http://crew.localhost:8000/",
  sphere: {
    domain: "crew.localhost:8000",
    logoUrl: Option.none(),
    name: "Crew Sphere",
  },
  supportEmail: "support@example.com",
  viewer: Option.none(),
  year: 2026,
  ...overrides,
});

export const player: ShellViewer = {
  avatarUrl: Option.none(),
  email: "player@example.com",
  hasPanelAccess: false,
  name: "Ola Player",
};

export const manager: ShellViewer = {
  ...player,
  hasPanelAccess: true,
  name: "Mira Manager",
};
