import { router } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { MergeCandidate as Candidate } from "../../generated/MergeCandidate";
import type { MergeConfirm } from "../../generated/MergeConfirm";
import type { MergePick } from "../../generated/MergePick";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell } from "../../layouts/Panel";
import { facilitatorTabs } from "./Facilitators";

type Props = {
  shell: ShellProps;
  chrome: Chrome;
  basket: Candidate[];
  query: string;
  results: Candidate[];
  confirm: MergeConfirm | null;
};

const legend = "text-xs font-medium text-foreground-muted mb-1";

function Name({ candidate, linked }: { candidate: Candidate; linked: string }) {
  return (
    <span>
      {candidate.displayName}
      {candidate.linked && <span className="text-foreground-muted"> · {linked}</span>}
    </span>
  );
}

function Radios({
  name,
  picks,
  onChange,
}: {
  name: string;
  picks: MergePick[];
  onChange?: (value: string) => void;
}) {
  return picks.map((pick) => (
    <label key={pick.value} className="flex items-center gap-2 py-1 text-sm text-foreground">
      <input
        type="radio"
        name={name}
        value={pick.value}
        defaultChecked={pick.checked}
        onChange={onChange === undefined ? undefined : () => onChange(pick.value)}
      />
      <span>
        {pick.label}
        {pick.sources !== null && <span className="text-foreground-muted"> · {pick.sources}</span>}
      </span>
    </label>
  ));
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="card">
      <div className="card-body">{children}</div>
    </div>
  );
}

function slugsQuery(basket: Candidate[]) {
  return basket.map((item) => `facilitator_slugs=${encodeURIComponent(item.slug)}`).join("&");
}

/** The reconcile step: the target and what the selection disagrees on, then the merge. */
function ConfirmForm({ props, confirm }: { props: Props; confirm: MergeConfirm }) {
  const { t } = translator(props.shell.locale);
  const base = `/panel/event/${props.chrome.event.slug}/facilitators/merge/`;
  const [asking, setAsking] = useState(false);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "");
    setData({
      facilitator_slugs: props.basket.map((item) => item.slug),
      target_slug: value("target_slug"),
      display_name: confirm.unanimousName ?? value("display_name"),
      accreditation_type: confirm.unanimousAccreditation ?? value("accreditation_type"),
      keep: Object.fromEntries(
        confirm.fields.map((field) => [String(field.id), value(`personal_${field.id}`)]),
      ),
    });
    setAsking(true);
  };
  // NOTE: the choices default to the target's own answers, so picking another target
  // fetches them again.
  const retarget = (slug: string) =>
    router.visit(
      `${base}?confirm=1&${slugsQuery(props.basket)}&target_slug=${encodeURIComponent(slug)}`,
      {
        replace: true,
        preserveScroll: true,
      },
    );
  const disputed =
    confirm.names.length > 0 || confirm.accreditations.length > 0 || confirm.fields.length > 0;
  return (
    <form method="post" onSubmit={submit} className="max-w-2xl space-y-6">
      <Card>
        <h3 className="text-lg font-semibold text-foreground mb-2">{t("Merge target")}</h3>
        <p className="text-sm text-foreground-muted mb-4">
          {t(
            "Sessions of all selected facilitators move to the target; the other facilitators are deleted.",
          )}
        </p>
        <fieldset className="space-y-2">
          <legend className="sr-only">{t("Merge target")}</legend>
          <Radios name="target_slug" picks={confirm.targets} onChange={retarget} />
        </fieldset>
      </Card>
      {disputed && (
        <Card>
          <h3 className="text-lg font-semibold text-foreground mb-2">{t("Reconcile values")}</h3>
          <p className="text-sm text-foreground-muted mb-4">
            {t(
              "Where the selected facilitators disagree, choose what the merged facilitator keeps.",
            )}
          </p>
          <div className="divide-y divide-border">
            {confirm.names.length > 0 && (
              <fieldset className="py-4 first:pt-0 last:pb-0">
                <legend className={legend}>{t("Display Name")}</legend>
                <Radios name="display_name" picks={confirm.names} />
              </fieldset>
            )}
            {confirm.accreditations.length > 0 && (
              <fieldset className="py-4 first:pt-0 last:pb-0">
                <legend className={legend}>{t("Accreditation")}</legend>
                <Radios name="accreditation_type" picks={confirm.accreditations} />
              </fieldset>
            )}
            {confirm.fields.map((field) => (
              <fieldset key={field.id} className="py-4 first:pt-0 last:pb-0">
                <legend className={legend}>{field.name}</legend>
                <Radios name={`personal_${field.id}`} picks={field.picks} />
              </fieldset>
            ))}
          </div>
        </Card>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-danger px-4 py-2 text-sm">
          <span className="btn-label">{t("Merge")}</span>
        </button>
        <a href={`${base}?${slugsQuery(props.basket)}`} className="btn btn-secondary">
          {t("Back")}
        </a>
      </div>
      <ConfirmDialog
        open={asking}
        message={t("This cannot be undone. Merge the selected facilitators?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Merge") }}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          if (data !== null) router.post(base, data as never);
        }}
      />
    </form>
  );
}

/** The collect step: a basket built by searching, as a plain GET form like Django's. */
function SearchForm({ props }: { props: Props }) {
  const { t } = translator(props.shell.locale);
  const linked = t("Linked");
  return (
    <form method="get" className="max-w-2xl space-y-6">
      {/* NOTE: first in the form, so Enter in the search box searches rather than removes. */}
      <button type="submit" className="sr-only">
        {t("Search")}
      </button>
      <Card>
        <h3 className="text-lg font-semibold text-foreground mb-2">
          {t("Selected for merge")} ({props.basket.length})
        </h3>
        {props.basket.length > 0 ? (
          <ul className="space-y-2">
            {props.basket.map((item) => (
              <li
                key={item.slug}
                className="flex items-center justify-between gap-3 text-sm text-foreground"
              >
                <input type="hidden" name="facilitator_slugs" value={item.slug} />
                <Name candidate={item} linked={linked} />
                <button
                  type="submit"
                  name="remove"
                  value={item.slug}
                  className="btn btn-secondary text-sm"
                >
                  {t("Remove")}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-foreground-muted">
            {t("Search below and add at least two facilitators to merge.")}
          </p>
        )}
        {props.basket.length >= 2 && (
          <div className="mt-4">
            <button type="submit" name="confirm" value="1" className="btn btn-primary">
              {t("Review and merge")}
            </button>
          </div>
        )}
      </Card>
      <Card>
        <label
          htmlFor="merge-search"
          className="block text-xs font-medium text-foreground-muted mb-1"
        >
          {t("Search")}
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            id="merge-search"
            name="q"
            defaultValue={props.query}
            placeholder={t("Name, linked user or field values")}
            className="w-full px-3 py-2 border border-border rounded-lg text-sm"
          />
          <button type="submit" className="btn btn-secondary">
            {t("Search")}
          </button>
        </div>
        {props.query !== "" &&
          (props.results.length > 0 ? (
            <ul className="mt-4 space-y-2">
              {props.results.map((item) => (
                <li
                  key={item.slug}
                  className="flex items-center justify-between gap-3 text-sm text-foreground"
                >
                  <Name candidate={item} linked={linked} />
                  <button
                    type="submit"
                    name="add"
                    value={item.slug}
                    className="btn btn-secondary text-sm"
                  >
                    {t("Add")}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-foreground-muted">
              {t("No facilitators match your search.")}
            </p>
          ))}
      </Card>
    </form>
  );
}

/** Django's `panel/facilitator-merge.html`. */
export default function FacilitatorMerge(props: Props) {
  const { shell, chrome, confirm } = props;
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/facilitators`;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="facilitators"
      title={t("Merge facilitators")}
      subtitle={`${chrome.event.name} · ${t("Facilitators")}`}
    >
      <TabShell tabs={facilitatorTabs(t, base, "merge")}>
        {confirm === null ? (
          <SearchForm props={props} />
        ) : (
          <ConfirmForm props={props} confirm={confirm} />
        )}
      </TabShell>
    </PanelLayout>
  );
}
