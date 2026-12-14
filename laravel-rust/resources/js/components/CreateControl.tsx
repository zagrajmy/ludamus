import { useEffect, useRef, useState } from "react";

import type { CreateOption } from "../generated/CreateOption";
import type { IconData } from "./Icon";

import { Icon } from "./Icon";
import { calendarDaysOutline, plusOutline, userGroupOutline, xMarkMini } from "./icons";

type Option = {
  href: string;
  button: string;
  title: string;
  description: string;
  icon: IconData;
};

const PARAM = "organize";
const wantsDialog = () =>
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has(PARAM);

function options(kinds: CreateOption[], t: (msgid: string) => string): Option[] {
  return kinds.map((kind) =>
    kind === "event"
      ? {
          href: "/panel/events/new/",
          button: t("Create event"),
          title: t("Event"),
          description: t(
            "For a convention or a bigger meetup. Collect program proposals and build a timetable.",
          ),
          icon: calendarDaysOutline,
        }
      : {
          href: "/encounters/create/",
          button: t("Create encounter"),
          title: t("Encounter"),
          description: t(
            "Just a description, a time and a place. Best for online RPG sessions, game jams and freeform meetups.",
          ),
          icon: userGroupOutline,
        },
  );
}

/** One option links straight to its form; two open a dialog that asks which. */
export function CreateControl({
  kinds,
  t,
  className = "",
}: {
  kinds: CreateOption[];
  t: (msgid: string) => string;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(wantsDialog);
  const choices = options(kinds, t);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
    }
    if (!open && element.open) {
      element.close();
    }
  }, [open]);

  const [only] = choices;
  if (only === undefined) {
    return null;
  }
  if (choices.length === 1) {
    return (
      <a href={only.href} className={`btn btn-primary px-4 py-2 text-sm ${className}`}>
        <Icon icon={plusOutline} className="w-4 h-4" />
        {only.button}
      </a>
    );
  }
  return (
    <>
      <a
        href={`?${PARAM}=1`}
        className={`btn btn-primary px-4 py-2 text-sm ${className}`}
        aria-controls="organize-modal"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        <Icon icon={plusOutline} className="w-4 h-4" />
        {t("Organize")}
      </a>
      <dialog
        ref={dialog}
        id="organize-modal"
        className="modal w-[calc(100%-2rem)] max-w-2xl p-0"
        aria-labelledby="organize-modal-title"
        onCancel={(event) => {
          event.preventDefault();
          setOpen(false);
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            setOpen(false);
          }
        }}
      >
        <div className="flex items-center justify-between gap-3 px-6 pt-5">
          <h2 id="organize-modal-title" className="text-lg font-semibold text-foreground">
            {t("What do you want to organize?")}
          </h2>
          <button
            type="button"
            className="icon-btn icon-btn-clear size-11 shrink-0 justify-center"
            aria-label={t("Close")}
            onClick={() => setOpen(false)}
          >
            <Icon icon={xMarkMini} className="w-5 h-5" />
          </button>
        </div>
        <div className="grid gap-3 px-6 pt-4 pb-6 sm:grid-cols-2">
          {choices.map((choice, index) => (
            <a
              key={choice.href}
              href={choice.href}
              aria-labelledby={`organize-${index}-title`}
              aria-describedby={`organize-${index}-description`}
              className="group flex flex-col gap-2 rounded-xl border border-border bg-bg-secondary p-5 text-left transition-colors duration-150 hover:border-primary hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span className="flex items-center justify-between gap-3">
                <span
                  id={`organize-${index}-title`}
                  className="text-lg font-semibold text-foreground text-box-trim-both"
                >
                  {choice.title}
                </span>
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-proposal-surface text-foreground-secondary ring-1 ring-inset ring-border transition-colors duration-150 group-hover:bg-primary-light group-hover:text-primary group-hover:ring-primary/30 group-focus-visible:bg-primary-light group-focus-visible:text-primary group-focus-visible:ring-primary/30">
                  <Icon icon={choice.icon} className="size-5" />
                </span>
              </span>
              <span
                id={`organize-${index}-description`}
                className="text-sm text-foreground-secondary text-pretty"
              >
                {choice.description}
              </span>
            </a>
          ))}
        </div>
      </dialog>
    </>
  );
}
