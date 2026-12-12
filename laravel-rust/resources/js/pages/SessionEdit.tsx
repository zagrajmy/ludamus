import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import {
  type EditErrors,
  SessionEditFields,
  type SessionEditForm,
} from "../components/event/SessionEditFields";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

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
    const data = Object.fromEntries(
      [...new FormData(event.currentTarget)].map(([name, value]) => [name, String(value)]),
    );
    router.post(form.action, data, {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  return (
    <Shell shell={shell}>
      <header className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-foreground mb-2">
          {t("Edit proposal")}
        </h1>
        <p className="text-foreground-muted">{eventName}</p>
      </header>
      <div className="max-w-200 mx-auto card overflow-hidden flex flex-col pb-4">
        <form
          id={`session-${form.sessionId}-edit-form`}
          className="flex flex-col min-h-0 flex-auto"
          method="post"
          action={form.action}
          onSubmit={submit}
          noValidate
        >
          <div className="flex-auto min-h-0 overflow-y-auto px-6 py-5">
            <SessionEditFields form={form} errors={errors} autoFocus />
          </div>
          <div className="modal-footer-lg px-6 pt-4 flex items-center justify-end gap-2 border-t border-border shrink-0">
            <Link href={form.eventUrl} className="btn btn-secondary">
              {t("Cancel")}
            </Link>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {t("Save changes")}
            </button>
          </div>
        </form>
      </div>
    </Shell>
  );
}
