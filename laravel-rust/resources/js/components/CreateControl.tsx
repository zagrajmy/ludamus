import { useState } from "react";

import type { CreateOption } from "../generated/CreateOption";
import type { IconData } from "./Icon";

import { Button, DialogCloseButton } from "../tessera/Button";
import { Dialog } from "../tessera/Dialog";
import { LinkTile } from "../tessera/LinkTile";
import { calendarDaysOutline, plusOutline, userGroupOutline } from "./icons";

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
  const [open, setOpen] = useState(wantsDialog);
  const choices = options(kinds, t);

  const [only] = choices;
  if (only === undefined) {
    return null;
  }
  if (choices.length === 1) {
    return (
      <Button href={only.href} icon={plusOutline} className={className}>
        {only.button}
      </Button>
    );
  }
  return (
    <>
      <Button
        href={`?${PARAM}=1`}
        icon={plusOutline}
        className={className}
        aria-controls="organize-modal"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        {t("Organize")}
      </Button>
      <Dialog
        id="organize-modal"
        open={open}
        onClose={() => setOpen(false)}
        labelledBy="organize-modal-title"
        className="w-[calc(100%-2rem)] max-w-2xl p-0"
      >
        <div className="flex items-center justify-between gap-3 px-6 pt-5">
          <h2 id="organize-modal-title" className="text-lg font-semibold text-foreground">
            {t("What do you want to organize?")}
          </h2>
          <DialogCloseButton dialogId="organize-modal" onClick={() => setOpen(false)} />
        </div>
        <div className="grid gap-3 px-6 pt-4 pb-6 sm:grid-cols-2">
          {choices.map((choice, index) => (
            <LinkTile
              key={choice.href}
              idPrefix={`organize-${index}`}
              href={choice.href}
              title={choice.title}
              description={choice.description}
              icon={choice.icon}
            />
          ))}
        </div>
      </Dialog>
    </>
  );
}
