import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

/** Django's `panel/space-copy.html`: a subtree copied into another event of the sphere. */
export default function SpaceCopy({
  shell,
  chrome,
  spaceId,
  spaceName,
  targets,
}: {
  shell: ShellProps;
  chrome: Chrome;
  spaceId: number;
  spaceName: string;
  targets: Choice[];
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/venues`;
  const sole = targets.length === 1 ? targets[0] : undefined;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      `${base}/${spaceId}/do/copy`,
      Object.fromEntries(new FormData(event.currentTarget)),
      {
        preserveState: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  const error = errors.target_event;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="venues"
      title={t("Copy space")}
      subtitle={`${chrome.event.name} · ${spaceName}`}
    >
      <div className="panel-bleed">
        <div className="card card-body max-w-xl">
          <p className="mb-4 text-sm text-foreground-muted">
            {sole === undefined
              ? t(
                  'Copies "%(name)s" and everything inside it into the chosen event as a new top-level space.',
                ).replace("%(name)s", spaceName)
              : t(
                  'Copies "%(name)s" and everything inside it into %(target)s as a new top-level space.',
                )
                  .replace("%(name)s", spaceName)
                  .replace("%(target)s", sole.label)}
          </p>
          <form method="post" onSubmit={submit} className="space-y-4">
            <CsrfField />
            {sole === undefined ? (
              <div>
                <label
                  htmlFor="id_target_event"
                  className="block text-sm font-medium text-foreground-secondary mb-1"
                >
                  {t("Target Event")}
                </label>
                <select
                  id="id_target_event"
                  name="target_event"
                  required
                  aria-invalid={error !== undefined || undefined}
                  aria-describedby={error !== undefined ? "id_target_event_error" : undefined}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-bg-secondary text-foreground"
                >
                  {targets.map((target) => (
                    <option key={target.value} value={target.value}>
                      {target.label}
                    </option>
                  ))}
                </select>
                {error !== undefined && (
                  <p id="id_target_event_error" className="text-xs mt-1 text-danger">
                    {error}
                  </p>
                )}
              </div>
            ) : (
              <input type="hidden" name="target_event" value={sole.value} />
            )}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
                <span className="btn-label">{t("Cancel")}</span>
              </a>
              <button type="submit" className="btn btn-primary px-4 py-2 text-sm" disabled={busy}>
                <span className="btn-label">{t("Copy")}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
