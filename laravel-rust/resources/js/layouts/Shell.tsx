import { router } from "@inertiajs/react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { CommandData, CommandItem, EntryGroups } from "../command-menu/menu";
import type { ShellProps } from "../generated/ShellProps";

import {
  loadCommandMenu,
  markShellHydrated,
  setCommandData,
  toggleCommandMenu,
} from "../command-menu";
import { Avatar } from "../components/Avatar";
import { LogoLockup, LogoMark } from "../components/Brand";
import { ConsentBanner, ConsentReopen } from "../components/ConsentBanner";
import { CsrfField } from "../components/CsrfField";
import { DisclosureMenu } from "../components/DisclosureMenu";
import { EmailNag } from "../components/EmailNag";
import { FlashRegion } from "../components/FlashRegion";
import { Icon, type IconData } from "../components/Icon";
import {
  arrowRightOnRectangleMini,
  arrowRightOnRectangleOutline,
  bellOutline,
  calendarDaysMini,
  chatBubbleOvalLeftEllipsisMini,
  computerDesktopMini,
  homeMini,
  homeOutline,
  languageMini,
  magnifyingGlassOutline,
  moonMini,
  squares2x2Mini,
  squares2x2Outline,
  sunMini,
  swatchMini,
  userCircleMini,
  userCircleOutline,
  userGroupMini,
} from "../components/icons";
import { NotificationLink, NotificationOverlay } from "../components/NotificationLink";
import { restoreAddedNodes } from "../hydration";
import { LocaleContext, loadCatalog, type Locale, type Translate, translator, useT } from "../i18n";
import { adoptParley, parleyLive } from "../parley";
import { releaseEarlySessionClicks } from "../session-early";
import { installSound, isEnabled as isSoundEnabled, setEnabled as setSoundEnabled } from "../sound";

export type { ShellProps };

const iconButton =
  "relative w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-colors duration-150 hover:bg-bg-tertiary focus:outline-none focus-visible:bg-bg-tertiary text-foreground-secondary hover:text-foreground-primary";

const menuLink =
  "flex items-center gap-1.5 px-3.5 py-2.75 text-sm transition-colors duration-150 hover:bg-bg-tertiary text-foreground-secondary";

function Notifications({
  notifications,
  path,
}: {
  notifications: NonNullable<ShellProps["notifications"]>;
  path: string;
}) {
  const { t } = useT();
  // NOTE: Django's `components/notifications.html` composes the label from two msgids.
  const label =
    notifications.unread > 0
      ? `${t("Notifications")} (${notifications.unread} ${t("unread")})`
      : t("Notifications");
  return (
    <DisclosureMenu
      id="navbar-notifications-panel"
      label={label}
      buttonClass={iconButton}
      surfaceClass="w-72 rounded-lg shadow-lg border bg-bg-secondary border-border"
      button={
        <>
          <Icon icon={bellOutline} className="w-5 h-5" />
          {notifications.unread > 0 && (
            <span className="absolute top-1 right-[3px] min-w-4 h-4 px-1 rounded-full bg-coral-500 text-white text-[10px] leading-none font-semibold tabular-nums ring-2 ring-bg-secondary flex items-center justify-center">
              {notifications.unread > 99 ? "99+" : notifications.unread}
            </span>
          )}
        </>
      }
    >
      <div className="px-3.5 py-2.5 border-b rounded-t-lg border-border flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground-primary mb-0">{t("Notifications")}</p>
        {notifications.items.length > 0 && (
          <form method="post" action="/notifications/do/mark-read">
            <CsrfField />
            <input type="hidden" name="next" value={path} />
            <button
              type="submit"
              className="text-xs transition-colors duration-150 text-foreground-secondary hover:text-foreground-primary"
            >
              {t("Mark all read")}
            </button>
          </form>
        )}
      </div>
      {notifications.items.length === 0 && (
        <p className="px-3.5 py-3 text-sm text-foreground-secondary">
          {t("No notifications yet.")}
        </p>
      )}
      {notifications.items.map((item) => (
        <NotificationLink
          key={item.id}
          item={item}
          className={`block px-3.5 py-3 text-sm border-b last:border-b-0 transition-colors duration-150 hover:bg-bg-tertiary border-border ${item.isRead ? "" : "bg-bg-tertiary/40"}`}
        />
      ))}
      <a
        href="/notifications/"
        className="block px-3.5 py-2.5 text-sm text-center rounded-b-lg font-medium transition-colors duration-150 text-foreground-secondary hover:text-foreground-primary hover:bg-bg-tertiary"
      >
        {t("View all")}
      </a>
    </DisclosureMenu>
  );
}

function AccountMenu({ shell }: { shell: ShellProps }) {
  const { t } = useT();
  const viewer = shell.viewer;
  if (viewer === null) {
    return null;
  }
  return (
    <DisclosureMenu
      id="navbar-profile-panel"
      label={t("Account menu")}
      hover
      buttonClass="relative w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-shadow duration-150 ring-2 ring-transparent hover:ring-coral-500/30 focus:outline-none focus:ring-coral-500/50 before:absolute before:-inset-1 before:content-['']"
      button={<Avatar name={viewer.name} url={viewer.avatarUrl} size="size-8" />}
      corridor={
        <span
          aria-hidden="true"
          className="absolute right-0 -top-2 block h-2 w-48 pointer-events-auto [clip-path:polygon(81.25%_0,100%_0,100%_100%,0_100%)]"
        />
      }
      // NOTE: grows out of the avatar: the w-48 surface less half the 2.25rem button, at its bottom edge.
      origin="origin-[10.875rem_-0.5rem]"
      surfaceClass="w-48 rounded-lg shadow-lg border bg-bg-secondary border-border"
    >
      <div className="px-3.5 py-2.5 border-b rounded-t-lg border-border">
        <p className="text-sm font-medium truncate text-foreground-primary" title={viewer.name}>
          {viewer.name}
        </p>
        <p className="text-xs truncate mt-0.5 text-foreground-secondary" title={viewer.email}>
          {viewer.email}
        </p>
      </div>
      {shell.links.panel !== null && (
        <a href={shell.links.panel} className={menuLink}>
          <Icon icon={squares2x2Outline} className="w-4 h-4 opacity-60" />
          {t("Panel")}
        </a>
      )}
      <a href={shell.links.dashboard} className={menuLink}>
        <Icon icon={homeOutline} className="w-4 h-4 opacity-60" />
        {t("Your dashboard")}
      </a>
      <a href={shell.links.profile} className={menuLink}>
        <Icon icon={userCircleOutline} className="w-4 h-4 opacity-60" />
        {t("Edit profile")}
      </a>
      <a href={shell.links.logout} className={`${menuLink} border-t rounded-b-lg border-border`}>
        <Icon icon={arrowRightOnRectangleOutline} className="w-4 h-4 opacity-60" />
        {t("Log out")}
      </a>
    </DisclosureMenu>
  );
}

/** Django's `command-menu-entries.html`: the fetched entries as the menu's groups. */
const entryGroups =
  ({ t }: Translate): EntryGroups =>
  ({ create, events, encounters }) => {
    const groups: CommandData["groups"] = [];
    if (create.length > 0) {
      groups.push({
        heading: t("Create"),
        rows: create.map((option) =>
          option === "event"
            ? { label: t("Create event"), glyph: calendarDaysMini, href: "/panel/events/new/" }
            : { label: t("Create encounter"), glyph: userGroupMini, href: "/encounters/create/" },
        ),
      });
    }
    const dated = (glyph: IconData) => (entry: (typeof events)[number]) => ({
      label: entry.label,
      hint: entry.when,
      glyph,
      href: entry.href,
    });
    if (events.length > 0) {
      groups.push({
        heading: t("Events in the panel"),
        searchOnly: true,
        rows: events.map(dated(calendarDaysMini)),
      });
    }
    if (encounters.length > 0) {
      groups.push({
        heading: t("Your encounters"),
        searchOnly: true,
        rows: encounters.map(dated(userGroupMini)),
      });
    }
    return groups;
  };

/** Django's `command-menu.html`: what the menu offers, as links and the settings it runs. */
function commandData(
  shell: ShellProps,
  translate: Translate,
  theme: Theme,
  setTheme: (theme: Theme) => void,
): CommandData {
  const { t } = translate;
  const { links } = shell;
  const goTo: CommandItem[] = [{ label: t("Events"), glyph: calendarDaysMini, href: links.home }];
  if (shell.viewer === null) {
    goTo.push({ label: t("Log in"), glyph: arrowRightOnRectangleMini, href: links.login });
  } else {
    goTo.push({ label: t("Your dashboard"), glyph: homeMini, href: links.dashboard });
    if (links.panel !== null) {
      goTo.push({ label: t("Panel"), glyph: squares2x2Mini, href: links.panel });
    }
    goTo.push(
      { label: t("Edit profile"), glyph: userCircleMini, href: links.profile },
      { label: t("Log out"), glyph: arrowRightOnRectangleMini, href: links.logout },
    );
  }
  const language = (code: Locale, name: string, flag: string): CommandItem => ({
    label: name,
    glyph: flag,
    lang: code,
    checked: shell.locale === code,
    // The new language's catalog arrives before the page re-renders in it.
    run: () =>
      void loadCatalog(code).then(() =>
        router.post("/language/", { language: code, next: shell.path }),
      ),
  });
  const themeGlyph: Record<Theme, IconData> = {
    system: computerDesktopMini,
    light: sunMini,
    dark: moonMini,
  };
  return {
    copy: {
      title: t("Command menu"),
      placeholder: t("Search or jump to…"),
      empty: t("No results found."),
      back: t("Back"),
      entriesError: t("Your events and encounters did not load. Reload the page to search them."),
    },
    entriesUrl: shell.viewer === null ? null : "/command-menu/",
    entryGroups: entryGroups(translate),
    groups: [
      { heading: t("Go to"), rows: goTo },
      {
        heading: t("Settings"),
        rows: [
          {
            // Findable by "language" in every language: whoever needs the switch may not read
            // the one on screen.
            label: t("Language"),
            glyph: languageMini,
            keywords: ["language", "język"],
            items: [language("pl", "Polski", "🇵🇱"), language("en", "English", "🇬🇧")],
          },
          {
            label: t("Theme"),
            glyph: swatchMini,
            items: themes.map((choice) => ({
              label: themeTitles(translate)[choice],
              glyph: themeGlyph[choice],
              checked: theme === choice,
              run: () => setTheme(choice),
            })),
          },
        ],
      },
    ],
  };
}

function CommandMenuButton() {
  const { t } = useT();
  const [shortcut, setShortcut] = useState("Ctrl K");
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.userAgent)) setShortcut("⌘K");
  }, []);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K"
      onClick={toggleCommandMenu}
      // A pointer or focus on the button is a likely opening: start loading.
      onPointerEnter={() => void loadCommandMenu()}
      onFocus={() => void loadCommandMenu()}
      className="size-9 justify-center rounded-full flex items-center cursor-pointer transition-colors duration-150 hover:bg-bg-tertiary focus:outline-none focus-visible:bg-bg-tertiary text-foreground-secondary hover:text-foreground-primary md:w-42 md:mr-1 md:justify-start md:gap-2 md:ps-2.75 md:pe-2 md:rounded-[10px] md:bg-foreground/6 md:text-foreground-muted md:hover:bg-foreground/10 md:focus-visible:bg-foreground/10"
    >
      <Icon icon={magnifyingGlassOutline} className="size-5 md:size-4 shrink-0" />
      <span className="sr-only md:not-sr-only md:flex-1 md:text-start md:text-sm">
        {t("Search")}
      </span>
      <kbd
        aria-hidden="true"
        className="hidden md:inline-flex items-center h-5 px-1.5 rounded-[5px] border border-border bg-bg-secondary font-sans text-[11px] font-medium tracking-wide whitespace-nowrap text-foreground-muted"
      >
        {shortcut}
      </kbd>
    </button>
  );
}

function Navbar({ shell }: { shell: ShellProps }) {
  const { t } = useT();
  return (
    <nav className="sticky top-0 z-50 border-b bg-bg-secondary border-border panel:static print:hidden">
      <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 panel:max-w-none lg:panel:px-4">
        <div className="flex justify-between h-14">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-1 text-neutral-800 dark:text-neutral-200">
              <a
                href={shell.links.home}
                className="flex items-center gap-1"
                data-brand-hover="tuck-in"
              >
                <LogoMark className="size-6 sm:hidden w-auto" />
                <span className="sr-only sm:hidden">zagrajmy</span>
                <LogoLockup className="hidden sm:block h-8 w-auto" />
              </a>
              {!shell.isRootSphere && (
                <a
                  href={shell.links.sphereHome}
                  className="flex items-center gap-2 text-xl font-semibold tracking-tight"
                >
                  <span className="text-foreground-muted" aria-hidden="true">
                    /
                  </span>
                  {shell.sphereLogo !== null && (
                    <img
                      src={shell.sphereLogo}
                      alt=""
                      width="24"
                      height="24"
                      className="h-6 w-[35px] rounded object-contain"
                    />
                  )}
                  <span className={shell.sphereLogo === null ? "" : "max-sm:hidden"}>
                    {shell.sphereName}
                  </span>
                </a>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 -translate-y-px">
            <CommandMenuButton />
            {shell.notifications !== null && (
              <Notifications notifications={shell.notifications} path={shell.path} />
            )}
            {shell.viewer === null ? (
              <span className="inline-flex -translate-y-[.5px]">
                <a href={shell.links.login} className="btn btn-primary text-sm">
                  {t("Log in")}
                </a>
              </span>
            ) : (
              <AccountMenu shell={shell} />
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}

type Theme = "system" | "light" | "dark";

const themes: Theme[] = ["system", "light", "dark"];

// Literal calls, so scripts/catalog.mjs finds the msgids.
const themeTitles = ({ t }: Translate): Record<Theme, string> => ({
  system: t("System theme"),
  light: t("Light theme"),
  dark: t("Dark theme"),
});

const themeLabels = ({ t }: Translate): Record<Theme, string> => ({
  system: t("system"),
  light: t("light"),
  dark: t("dark"),
});

const themeGlyphs: Record<Theme, { d: string; transform: string }> = {
  system: {
    d: "M0.5 3.25C0.5 1.45507 1.95507 0 3.75 0H8.25C10.0449 0 11.5 1.45507 11.5 3.25V11.25V12H10.75H1.25H0.5V11.25V3.25ZM3.75 1.5C2.7835 1.5 2 2.2835 2 3.25V10.5H10V3.25C10 2.2835 9.2165 1.5 8.25 1.5H3.75ZM3 3.5C3 2.94772 3.44772 2.5 4 2.5H8C8.55228 2.5 9 2.94772 9 3.5V7H3V3.5ZM6.5 9.5H9V8H6.5V9.5Z",
    transform: "translate(2.5, 2)",
  },
  light: {
    d: "M7.75 1V0.25H6.25V1V1.25V2H7.75V1.25V1ZM7 9C8.10457 9 9 8.10457 9 7C9 5.89543 8.10457 5 7 5C5.89543 5 5 5.89543 5 7C5 8.10457 5.89543 9 7 9ZM7 10.5C8.933 10.5 10.5 8.933 10.5 7C10.5 5.067 8.933 3.5 7 3.5C5.067 3.5 3.5 5.067 3.5 7C3.5 8.933 5.067 10.5 7 10.5ZM7.75 12V12.75V13V13.75H6.25V13V12.75V12H7.75ZM12 6.25H12.75H13H13.75V7.75H13H12.75H12V6.25ZM1 6.25H0.25V7.75H1H1.25H2V6.25H1.25H1ZM10.0052 2.93414L10.5355 2.40381L10.7123 2.22703L11.2426 1.6967L12.3033 2.75736L11.773 3.28769L11.5962 3.46447L11.0659 3.9948L10.0052 2.93414ZM2.22703 10.7123L1.6967 11.2426L2.75736 12.3033L3.28769 11.773L3.46447 11.5962L3.9948 11.0659L2.93414 10.0052L2.40381 10.5355L2.22703 10.7123ZM2.93414 3.9948L2.40381 3.46447L2.22703 3.28769L1.6967 2.75736L2.75736 1.6967L3.28769 2.22703L3.46447 2.40381L3.9948 2.93414L2.93414 3.9948ZM10.7123 11.773L11.2426 12.3033L12.3033 11.2426L11.773 10.7123L11.5962 10.5355L11.0659 10.0052L10.0052 11.0659L10.5355 11.5962L10.7123 11.773Z",
    transform: "translate(1.25, 1.25)",
  },
  dark: {
    d: "M10.5 0.25V1V1.5H11L11.75 1.5V3H11H10.5V3.5V4.25H9V3.5V3H8.5H7.75V1.5H8.5H9V1V0.25H10.5ZM3.25514 2.75496C2.33413 3.53491 1.75 4.69972 1.75 6C1.75 8.34721 3.65279 10.25 6 10.25C7.30029 10.25 8.4651 9.66587 9.24505 8.74485C9.16377 8.74827 9.08207 8.74999 9 8.74999C5.82436 8.74999 3.25 6.17563 3.25 2.99999C3.25 2.91792 3.25172 2.83623 3.25514 2.75496ZM0.25 6C0.25 3.51072 1.83142 1.39271 4.042 0.592193L5.00256 1.55275C4.83933 2.00347 4.75 2.49047 4.75 2.99999C4.75 5.3472 6.65279 7.24999 9 7.24999C9.50953 7.24999 9.99653 7.16065 10.4473 6.99743L11.4078 7.95798C10.6073 10.1686 8.48929 11.75 6 11.75C2.82436 11.75 0.25 9.17564 0.25 6Z",
    transform: "translate(2.25, 2.25)",
  },
};

function readTheme(): Theme {
  try {
    const stored = window.localStorage.getItem("theme");
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

// Django's theme script: transitions pause while the colours swap, and the pause lifts two
// frames later so the swap paints under it without a synchronous style pass.
function pauseTransitions() {
  const pause = document.createElement("style");
  pause.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.append(pause);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      pause.remove();
    });
  });
}

function applyTheme(theme: Theme) {
  pauseTransitions();
  const dark =
    theme === "dark" ||
    (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.remove("light", "dark");
  document.documentElement.classList.add(dark ? "dark" : "light");
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#171717" : "#fdfcfb");
}

function ThemeSwitcher({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  const translate = useT();
  const { t } = translate;
  return (
    <fieldset className="relative flex items-center gap-0.5 rounded-lg p-0.5 bg-bg-tertiary">
      <legend className="sr-only">{t("Select a display theme:")}</legend>
      <span
        className="theme-indicator absolute w-8 h-8 rounded-md transition-transform duration-200 ease-out bg-bg-secondary shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
        style={{ transform: `translateX(${themes.indexOf(theme) * 34}px)` }}
      />
      {themes.map((choice) => (
        <span key={choice} className="relative h-full z-10">
          <input
            type="radio"
            name="theme"
            value={choice}
            id={`theme-${choice}`}
            className="sr-only peer"
            checked={theme === choice}
            onChange={() => setTheme(choice)}
          />
          <label
            htmlFor={`theme-${choice}`}
            className="flex items-center justify-center w-8 h-8 rounded-md cursor-pointer transition-colors text-foreground-muted"
            title={themeTitles(translate)[choice]}
          >
            <span className="sr-only">{themeLabels(translate)[choice]}</span>
            <svg
              height="16"
              width="16"
              strokeLinejoin="round"
              viewBox="0 0 16 16"
              className="text-current"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d={themeGlyphs[choice].d}
                fill="currentColor"
                transform={themeGlyphs[choice].transform}
              />
            </svg>
          </label>
        </span>
      ))}
    </fieldset>
  );
}

function SoundToggle() {
  const { t } = useT();
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(isSoundEnabled());
    return installSound();
  }, []);
  const toggle = () => {
    setSoundEnabled(!on);
    setOn(!on);
  };
  return (
    <label
      className="group inline-flex items-center justify-center p-1.5 rounded-full cursor-pointer bg-bg-tertiary text-foreground-muted transition-colors hover:text-foreground border border-transparent hover:border-border has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
      title={on ? t("Mute interface sounds") : t("Enable interface sounds")}
    >
      <input
        type="checkbox"
        className="peer sr-only"
        data-sound-toggle
        checked={on}
        onChange={toggle}
      />
      <span className="sr-only">{t("Toggle interface sound")}</span>
      <svg
        fill="none"
        viewBox="0 0 24 24"
        strokeWidth="1.5"
        stroke="currentColor"
        aria-hidden="true"
        width="24"
        height="24"
        className="shrink-0 w-4 h-4 hidden peer-checked:block"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z"
        />
      </svg>
      <svg
        fill="none"
        viewBox="0 0 24 24"
        strokeWidth="1.5"
        stroke="currentColor"
        aria-hidden="true"
        width="24"
        height="24"
        className="shrink-0 w-4 h-4 peer-checked:hidden"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M17.25 9.75 19.5 12m0 0 2.25 2.25M19.5 12l2.25-2.25M19.5 12l-2.25 2.25m-10.5-6 4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z"
        />
      </svg>
    </label>
  );
}

function Footer({
  shell,
  theme,
  setTheme,
}: {
  shell: ShellProps;
  theme: Theme;
  setTheme: (theme: Theme) => void;
}) {
  const { t } = useT();
  const license = t(
    '<a href="%(source_url)s">Source code</a> available under&nbsp;<a href="%(license_url)s">AGPL-3.0</a>.',
    {
      source_url: "https://github.com/zagrajmy/ludamus",
      license_url: "https://github.com/zagrajmy/ludamus/blob/main/LICENSE",
    },
  );
  return (
    <footer className="border-t py-6 bg-bg-secondary border-border print:hidden">
      <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 panel:max-w-none lg:panel:px-4">
        <div className="flex justify-end items-center gap-2 mb-4">
          <SoundToggle />
          <ThemeSwitcher theme={theme} setTheme={setTheme} />
        </div>
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 text-sm text-foreground-secondary [&_a]:underline [&_a]:decoration-foreground-muted/50 [&_a:hover]:text-primary [&_a:hover]:decoration-primary/50">
          <p className="text-pretty">
            © 2025–{shell.year} <a href="https://fancysnake.dev/">fancysnake</a> &amp;{" "}
            <a href="https://haspar.us/">hasparus</a>. <br className="sm:hidden" />
            <span dangerouslySetInnerHTML={{ __html: license }} />
          </p>
          <div className="flex flex-col items-start sm:flex-row sm:flex-wrap sm:justify-end gap-x-4 gap-y-2">
            {shell.posthog !== null && (
              <ConsentReopen
                className="hover:underline text-primary"
                label={t("Cookie settings")}
              />
            )}
            <a href={shell.links.about}>{t("About Zagrajmy")}</a>
            <a href="/brand/">{t("Brand")}</a>
            <a href={`mailto:${shell.supportEmail}`}>{t("Contact")}</a>
            <a href="/privacy-policy/">{t("Privacy Policy")}</a>
            <a href="/terms-of-service/">{t("Terms of Service")}</a>
            <a href={`/report/?url=${encodeURIComponent(shell.requestUrl)}`} rel="nofollow">
              {t("Report illegal content")}
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}

/** Django's chat root from `base.html`, with its launcher; `parley.ts` mounts the chat from it. */
function ParleyRoot({ pageRoom }: { pageRoom: string }) {
  const { t } = useT();
  const root = useRef<HTMLDivElement>(null);
  const [live] = useState(parleyLive);
  useEffect(() => {
    if (root.current) adoptParley(root.current);
  }, []);
  if (live) return null;
  return (
    <div
      ref={root}
      data-parley-root
      data-ph-block
      data-bootstrap-url="/parley/bootstrap/"
      data-close-label={t("Close chat")}
      data-loading={t("Gathering conversations…")}
      data-connection-error={t("Could not connect to the chat.")}
      data-retry={t("Try again")}
      data-page-room={pageRoom}
    >
      <button
        type="button"
        data-parley-launcher
        aria-controls="parley-panel"
        aria-expanded="false"
        className="parley-launcher fixed z-40 right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] grid size-11 place-items-center rounded-full bg-primary hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
        aria-label={t("Open chat")}
      >
        <Icon icon={chatBubbleOvalLeftEllipsisMini} className="shrink-0 size-5.5" />
      </button>
    </div>
  );
}

/** The `<h1>` Django's pages put in the `header` block. */
export const HEADER_TITLE = "text-2xl sm:text-3xl font-bold text-foreground mb-2";
/** Django's `description` paragraph, for a page that fills `description_text`. */
export const HEADER_DESCRIPTION = "mt-2 text-sm sm:text-base text-foreground-muted";

/** The page frame Django's `base.html` draws: navbar, main column, footer and command menu. */
export function Shell({
  shell,
  children,
  main = "grow flex flex-col max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-6 w-full mb-8",
  flashRegion = true,
  panel = false,
  parleyRoom = "",
  header,
  description,
}: {
  shell: ShellProps;
  children: ReactNode;
  /** The `<main>` classes; Django's landing drops the column width and padding. `null`
   * leaves the region to the page, as the panel's `main_region` block does. */
  main?: string | null;
  /** Django's messages region; the panel draws its own below its header. */
  flashRegion?: boolean;
  /** Django's `panel-shell` body class, which the `panel:` variant keys on. */
  panel?: boolean;
  /** Django's `parley_room` block: the chat this page belongs to. */
  parleyRoom?: string;
  /**
   * Django's `header` block inside `header_section`: the centred band above the body. `null`
   * is a page that leaves the block empty, which still draws the band's margins; leaving the
   * prop out is a page that drops `header_section` altogether.
   */
  header?: ReactNode;
  /** What replaces the band's `description` paragraph; left out, the paragraph stays, empty. */
  description?: ReactNode;
}) {
  const [theme, setThemeState] = useState<Theme>("system");
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Django's `app-scroll.ts`: a full-bleed child measures this scroller, not 100vw, which
    // ignores the stable scrollbar gutter both the viewport and this element reserve.
    const root = scroller.current;
    if (!root) return undefined;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--app-scroll-w", `${root.clientWidth}px`);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setThemeState(readTheme());
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const followSystem = () => {
      if (readTheme() === "system") {
        applyTheme("system");
      }
    };
    const followOtherTabs = (event: StorageEvent) => {
      if (event.key === "theme") {
        const next = readTheme();
        applyTheme(next);
        setThemeState(next);
      }
    };
    system.addEventListener("change", followSystem);
    window.addEventListener("storage", followOtherTabs);
    return () => {
      system.removeEventListener("change", followSystem);
      window.removeEventListener("storage", followOtherTabs);
    };
  }, []);
  const setTheme = (next: Theme) => {
    try {
      if (next === "system") {
        window.localStorage.removeItem("theme");
      } else {
        window.localStorage.setItem("theme", next);
      }
    } catch {
      // NOTE: private windows refuse storage; the theme then lasts for this page only.
    }
    applyTheme(next);
    setThemeState(next);
  };
  setCommandData(commandData(shell, translator(shell.locale), theme, setTheme));
  useEffect(() => {
    document.documentElement.lang = shell.locale;
  }, [shell.locale]);
  useLayoutEffect(restoreAddedNodes, []);
  useEffect(() => {
    markShellHydrated();
    releaseEarlySessionClicks();
  }, []);
  return (
    <LocaleContext.Provider value={shell.locale}>
      <div
        id="app-scroll"
        ref={scroller}
        className={`app-scroll relative ${panel ? "panel-shell" : ""}`}
      >
        <Navbar shell={shell} />
        {main === null ? (
          children
        ) : (
          <main className={main}>
            {flashRegion && <FlashRegion />}
            {header !== undefined && (
              <div className="mb-6 text-center">
                {header}
                {description ?? <p className={HEADER_DESCRIPTION} />}
              </div>
            )}
            {children}
          </main>
        )}
        <Footer shell={shell} theme={theme} setTheme={setTheme} />
        {shell.posthog !== null && <ConsentBanner />}
        {shell.notifications !== null && <NotificationOverlay />}
      </div>
      {shell.emailNag !== null && !panel && <EmailNag kind={shell.emailNag} />}
      {shell.parleyOpen && <ParleyRoot pageRoom={parleyRoom} />}
    </LocaleContext.Provider>
  );
}

export const shellTranslator = (shell: ShellProps) => translator(shell.locale);
