import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import type { ProfileSidebar } from "../generated/ProfileSidebar";
import type { ProfileTab } from "../generated/ProfileTab";
import type { ShellProps } from "./Shell";

import { Avatar } from "../components/Avatar";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon, type IconData } from "../components/Icon";
import {
  bellOutline,
  chevronRightOutline,
  fingerPrintOutline,
  shieldExclamationOutline,
  ticketOutline,
  userOutline,
  usersOutline,
  xMarkOutline,
} from "../components/icons";
import { translator, useT } from "../i18n";
import { Shell } from "./Shell";

function NavLink({
  tab,
  active,
  href,
  icon,
  label,
  hint,
  badge,
}: {
  // Tickets and Safety have no page here yet, so they never light up.
  tab?: ProfileTab;
  active: ProfileTab;
  href: string;
  icon: IconData;
  label: string;
  hint: string;
  badge?: string | null;
}) {
  return (
    <a
      href={href}
      aria-current={tab === active ? "page" : undefined}
      className="flex items-center gap-2.5 min-h-11 max-lg:min-h-15 max-lg:py-2 px-3 rounded-lg text-sm text-foreground-secondary hover:bg-bg-tertiary hover:text-foreground lg:aria-[current=page]:bg-bg-tertiary lg:aria-[current=page]:font-semibold lg:aria-[current=page]:text-foreground transition hover:duration-0"
    >
      <Icon icon={icon} className="size-4.5 shrink-0" />
      <span className="flex flex-col min-w-0 flex-1">
        <span className="max-lg:text-base max-lg:font-medium max-lg:text-foreground">{label}</span>
        <span className="lg:hidden text-foreground-muted">{hint}</span>
      </span>
      {badge !== null && badge !== undefined && (
        <span className="lg:hidden shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
          {badge}
        </span>
      )}
      <Icon
        icon={chevronRightOutline}
        className="lg:hidden size-4 shrink-0 text-foreground-muted"
      />
    </a>
  );
}

/** Django's `_profile_sidebar.html`: who is signed in and the profile's sections. */
function Sidebar({ sidebar }: { sidebar: ProfileSidebar }) {
  const { t } = useT();
  const active = sidebar.active;
  return (
    <aside className="w-full lg:w-66 lg:shrink-0 overflow-hidden rounded-2xl border border-border bg-bg-secondary">
      <div className="flex flex-col items-center gap-1 px-4 pt-6 pb-2 text-center border-b border-border">
        <Avatar name={sidebar.name} url={sidebar.avatarUrl} size="size-22" />
        <p className="mt-2 max-w-full break-words font-semibold" data-ph-mask="">
          {sidebar.name}
        </p>
        {sidebar.email !== "" && (
          <p className="max-w-full break-words text-sm text-foreground-muted" data-ph-mask="">
            {sidebar.email}
          </p>
        )}
        <a
          href="/crowd/profile/avatar/"
          className="inline-flex items-center min-h-11 px-3 text-sm text-foreground-secondary underline hover:text-foreground"
        >
          {t("Change avatar")}
        </a>
      </div>
      <nav className="flex flex-col gap-0.5 p-2" aria-label={t("Profile sections")}>
        <NavLink
          tab="profile"
          active={active}
          href="/crowd/profile/#personal"
          icon={userOutline}
          label={t("Personal Information")}
          hint={sidebar.personalHint}
        />
        <NavLink
          tab="parties"
          active={active}
          href="/crowd/profile/parties/"
          icon={usersOutline}
          label={t("Parties")}
          hint={sidebar.partiesHint}
          badge={sidebar.partiesBadge}
        />
        <NavLink
          active={active}
          href="/crowd/profile/tickets/"
          icon={ticketOutline}
          label={t("Tickets")}
          hint={t("Entry codes for events")}
        />
        <NavLink
          active={active}
          href="/crowd/profile/safety/"
          icon={shieldExclamationOutline}
          label={t("Safety")}
          hint={sidebar.safetyHint}
        />
        <NavLink
          tab="notifications"
          active={active}
          href="/crowd/profile/notifications/"
          icon={bellOutline}
          label={t("Notifications")}
          hint={sidebar.notificationsHint}
        />
        <NavLink
          tab="privacy"
          active={active}
          href="/crowd/profile/privacy/"
          icon={fingerPrintOutline}
          label={t("Privacy")}
          hint={sidebar.privacyHint}
        />
      </nav>
    </aside>
  );
}

/** Django's `profile_base.html` with its `{% bottom_sheet %}`: the sidebar, and the section
 * as a card beside it. */
export function ProfileLayout({
  shell,
  sidebar,
  title,
  closeUrl,
  children,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  title: string;
  closeUrl: string;
  children: ReactNode;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="max-w-5xl mx-auto w-full min-w-0 flex flex-col lg:flex-row lg:items-start gap-6">
        <Sidebar sidebar={sidebar} />
        <div className="flex-1 min-w-0">
          <section
            id="profile-section"
            className="rounded-2xl border border-border bg-bg-secondary p-4 sm:p-6"
            aria-labelledby="profile-section-title"
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <h1
                id="profile-section-title"
                className="text-lg lg:text-xl font-semibold min-w-0 break-words outline-none"
                tabIndex={-1}
              >
                {title}
              </h1>
              <a href={closeUrl} className="lg:hidden icon-btn size-11 items-center justify-center">
                <Icon icon={xMarkOutline} className="w-5 h-5" />
                <span className="sr-only">{t("Close")}</span>
              </a>
            </div>
            {children}
          </section>
        </div>
      </div>
    </Shell>
  );
}

/** Django's `syncModalsFromUrl`: a `<dialog>` opened by a link to `?key=value`, open again
 * when the address carries it, and the address following it open and shut. */
export function useUrlDialog(
  key: string,
  value = "1",
): {
  ref: RefObject<HTMLDialogElement | null>;
  open: () => void;
  close: () => void;
  onClose: () => void;
} {
  const ref = useRef<HTMLDialogElement>(null);
  const open = () => {
    const dialog = ref.current;
    if (dialog !== null && !dialog.open) dialog.showModal();
    const url = new URL(window.location.href);
    url.search = `?${key}=${value}`;
    window.history.replaceState(window.history.state, "", url);
  };
  const close = () => ref.current?.close();
  const onClose = () => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(key) === value) {
      url.searchParams.delete(key);
      window.history.replaceState(window.history.state, "", url);
    }
  };
  // NOTE: each page Inertia lands on (a refused form renders at its own address) says
  // again whether the dialog is open, even when it lands on the same address.
  const landed = usePage();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    const wanted = new URLSearchParams(window.location.search).get(key) === value;
    if (wanted && !dialog.open) dialog.showModal();
    if (!wanted && dialog.open) dialog.close();
  }, [key, value, landed]);
  return { ref, open, close, onClose };
}

/** Posts a form through Inertia, so the answer's flash and page arrive without a reload. */
export const postForm = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const form = event.currentTarget;
  router.post(form.getAttribute("action") ?? "", Object.fromEntries(new FormData(form)), {
    preserveScroll: true,
  });
};

export type Confirmation = { action: string; message: string; confirm: string };

/** Django's `data-confirm` forms: one question, then the post. */
export function useConfirm(): {
  ask: (confirmation: Confirmation) => void;
  dialog: ReactNode;
} {
  const { t } = useT();
  const [pending, setPending] = useState<Confirmation | null>(null);
  return {
    ask: setPending,
    dialog: (
      <ConfirmDialog
        open={pending !== null}
        message={pending?.message ?? ""}
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: pending?.confirm ?? "",
        }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending !== null) router.post(pending.action, {}, { preserveScroll: true });
        }}
      />
    ),
  };
}

export const DIALOG =
  "modal w-[calc(100%-2rem)] max-w-md p-0 m-auto rounded-xl border border-border bg-bg-secondary";
export const INPUT =
  "w-full border border-border aria-invalid:border-danger rounded-lg px-4 py-2 bg-bg-primary focus:outline-none focus:ring-2 focus:ring-primary";
