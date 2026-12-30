import { router } from "@inertiajs/react";
import { useState } from "react";

import type { Translate } from "../i18n";

import { Button } from "../tessera/Button";
import { ConfirmDialog } from "../tessera/Dialog";

const SAFETY_URL = "/crowd/profile/safety/";

export const setShadowban = (slug: string, banned: boolean) => {
  router.post(SAFETY_URL, { slug, banned: String(banned) }, { preserveScroll: true });
};

interface Person {
  readonly slug: string;
  readonly name: string;
}

/**
 * Django's `components/_shadowban_form.html`: the confirmation before a shadowban, with every
 * consequence. Open while `person` is set; `action` names the confirm button.
 */
export function ShadowbanDialog({
  person,
  action,
  t,
  onClose,
}: {
  person: Person | null;
  action: string;
  t: Translate["t"];
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={person !== null}
      variant="primary"
      message={[
        t("You stop seeing each other's listings on the board."),
        t("Sessions you run always look full to them, so they can never join."),
        t(
          "You get an email when they sign up at an event where you run a session, or into a session you play in.",
        ),
        t("We never tell them about it."),
      ].join("\n\n")}
      labels={{
        title: t("Do you want to shadowban %(name)s?", { name: person?.name ?? "" }),
        cancel: t("Cancel"),
        confirm: action,
      }}
      onClose={onClose}
      onConfirm={() => {
        if (person !== null) {
          setShadowban(person.slug, true);
        }
      }}
    />
  );
}

/** The board's text button that shadowbans one person after the confirmation. */
export function ShadowbanButton({
  person,
  label,
  t,
}: {
  person: Person;
  label: string;
  t: Translate["t"];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shrink-0" data-ph-block="">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        fullWidthMobile={false}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ShadowbanDialog
        person={open ? person : null}
        action={label}
        t={t}
        onClose={() => {
          setOpen(false);
        }}
      />
    </div>
  );
}
