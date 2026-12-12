import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { PanelAnnouncement as Announcement } from "../generated/PanelAnnouncement";

import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

const BASE = "/multiverse/panel/announcements";

/** Django's `sphere/panel/announcements/create.html` and `edit.html`. */
export default function SphereAnnouncementForm({
  shell,
  announcement,
}: {
  shell: ShellProps;
  announcement: Announcement | null;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const action = announcement === null ? `${BASE}/create/` : `${BASE}/${announcement.id}/edit/`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    router.post(
      action,
      {
        title: String(data.get("title") ?? ""),
        content: String(data.get("content") ?? ""),
        is_published: data.get("is_published") === null ? "" : "on",
      },
      { preserveState: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  const field = "w-full rounded-lg border border-border bg-bg-secondary px-3 py-2 text-sm";
  return (
    <Shell shell={shell}>
      <header className="mb-6">
        <h1 className="text-xl font-bold text-foreground">
          {announcement === null ? t("New announcement") : t("Edit announcement")}
        </h1>
        {announcement !== null && (
          <p className="mt-1 text-foreground-muted text-sm">{announcement.title}</p>
        )}
      </header>
      <form onSubmit={submit} className="card card-body max-w-2xl space-y-4" noValidate>
        <div className="space-y-1">
          <label className="block text-sm font-medium text-foreground" htmlFor="id_title">
            {t("Title")}
          </label>
          <input
            id="id_title"
            name="title"
            className={field}
            required
            maxLength={255}
            defaultValue={announcement?.title ?? ""}
            aria-invalid={errors.title !== undefined}
            aria-describedby={errors.title === undefined ? undefined : "id_title_errors"}
          />
          {errors.title !== undefined && (
            <div id="id_title_errors" role="alert">
              <p className="mt-1 text-xs text-danger">{errors.title}</p>
            </div>
          )}
        </div>
        <div className="space-y-1">
          <label className="block text-sm font-medium text-foreground" htmlFor="id_content">
            {t("Content")}
          </label>
          <textarea
            id="id_content"
            name="content"
            rows={8}
            className={field}
            required
            defaultValue={announcement?.content ?? ""}
            aria-invalid={errors.content !== undefined}
            aria-describedby={errors.content === undefined ? undefined : "id_content_errors"}
          />
          {errors.content !== undefined && (
            <div id="id_content_errors" role="alert">
              <p className="mt-1 text-xs text-danger">{errors.content}</p>
            </div>
          )}
        </div>
        <div className="space-y-1 pt-2 border-t border-border">
          <div className="flex items-center gap-2">
            <input
              id="id_is_published"
              type="checkbox"
              name="is_published"
              defaultChecked={announcement?.isPublished ?? true}
              aria-describedby="id_is_published_help"
            />
            <label htmlFor="id_is_published" className="text-sm font-medium text-foreground">
              {t("Published")}
            </label>
          </div>
          <p id="id_is_published_help" className="text-xs text-foreground-muted">
            {t("Visible on the public page. Uncheck to keep it as a draft.")}
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <Link href={`${BASE}/`} className="btn btn-secondary">
            {t("Cancel")}
          </Link>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {announcement === null ? t("Create") : t("Save")}
          </button>
        </div>
      </form>
    </Shell>
  );
}
