import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { PanelAnnouncement as Announcement } from "../generated/PanelAnnouncement";

import { translator } from "../i18n";
import { PanelLayout, type SphereChrome } from "../layouts/Panel";
import { type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Checkbox } from "../tessera/Checkbox";
import { FormErrors } from "../tessera/Field";
import { Input } from "../tessera/Input";
import { Label } from "../tessera/Label";
import { Textarea } from "../tessera/Textarea";

const BASE = "/multiverse/panel/announcements";
const LABEL = "block text-sm font-medium text-foreground";

/** Django's `sphere/panel/announcements/create.html` and `edit.html`. */
export default function SphereAnnouncementForm({
  shell,
  chrome,
  announcement,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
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
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="sphere-settings"
      title={announcement === null ? t("New announcement") : t("Edit announcement")}
      subtitle={announcement === null ? shell.sphereName : announcement.title}
      actions={false}
    >
      <div className="panel-bleed">
        <form onSubmit={submit} className="card card-body max-w-xl space-y-4" noValidate>
          <FormErrors errors={[errors.__all__]} />
          <div className="space-y-1">
            <Label bare className={LABEL} htmlFor="id_title">
              {t("Title")}
            </Label>
            <Input
              id="id_title"
              name="title"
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
            <Label bare className={LABEL} htmlFor="id_content">
              {t("Content")}
            </Label>
            <Textarea
              id="id_content"
              name="content"
              rows={8}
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
            <Checkbox
              id="id_is_published"
              name="is_published"
              label={t("Published")}
              defaultChecked={announcement?.isPublished ?? true}
              aria-describedby="id_is_published_help"
            />
            <p id="id_is_published_help" className="text-xs text-foreground-muted">
              {t("Visible on the public page. Uncheck to keep it as a draft.")}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-4 border-t border-border">
            <Button href={`${BASE}/`} visit variant="secondary" size="btn">
              {t("Cancel")}
            </Button>
            <Button size="btn" disabled={busy}>
              {announcement === null ? t("Create") : t("Save")}
            </Button>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
