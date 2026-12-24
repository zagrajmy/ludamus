import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import {
  editBody,
  type EditErrors,
  SessionEditFields,
  type SessionEditForm,
} from "../components/event/SessionEditFields";
import { translator } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { Button } from "../tessera/Button";

/** Django's `event/session-edit-page.html`: where a pending proposal's author edits it, since
 * an unscheduled proposal has no session dialog to edit it in. */
export default function SessionEdit({
  shell,
  form,
  eventName,
}: {
  shell: ShellProps;
  form: SessionEditForm;
  eventName: string;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as EditErrors;
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(form.action, editBody(event.currentTarget), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  return (
    <Shell
      shell={shell}
      header={<h1 className={HEADER_TITLE}>{t("Edit proposal")}</h1>}
      description={eventName}
    >
      <div className="max-w-200 mx-auto card overflow-hidden flex flex-col pb-4">
        <form
          id={`session-${form.sessionId}-edit-form`}
          className="flex flex-col min-h-0 flex-auto"
          method="post"
          action={form.action}
          onSubmit={submit}
          noValidate
        >
          <div className="@container flex-auto min-h-0 overflow-y-auto">
            <SessionEditFields form={form} errors={errors} autoFocus />
          </div>
          <div className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0">
            <Button href={form.eventUrl} visit variant="secondary" fullWidthMobile={false}>
              {t("Cancel")}
            </Button>
            <Button fullWidthMobile={false} disabled={busy}>
              {t("Save changes")}
            </Button>
          </div>
        </form>
      </div>
    </Shell>
  );
}
