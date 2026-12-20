import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { DiscountRow } from "../../generated/DiscountRow";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import {
  adjustmentsHorizontalOutline,
  arrowDownTrayOutline,
  arrowPathOutline,
  pencilSquareOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { ConfirmDialog } from "../../tessera/Dialog";

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";
const control =
  "w-full border border-border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";
const button =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium";
const secondary = `${button} border border-border bg-bg-secondary hover:bg-bg-tertiary`;

type T = (msgid: string) => string;

/** Django's assign dialog: the `DiscountForm` for one facilitator without a discount. */
function AssignDialog({
  row,
  kinds,
  action,
  back,
  onClose,
  t,
}: {
  row: DiscountRow;
  kinds: Choice[];
  action: string;
  back: string;
  onClose: () => void;
  t: T;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const id = `discount-assign-modal-${row.facilitatorId}`;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    router.post(
      action,
      { ...data, next: back },
      { preserveScroll: true, preserveState: true, onSuccess: onClose },
    );
  };
  const field = (name: string, label: string, input: ReactNode) => (
    <div className="mb-4">
      <label
        htmlFor={`discount_${row.facilitatorId}_${name}`}
        className="block text-sm font-medium mb-1"
      >
        {label}
      </label>
      {input}
      {errors[name] && <p className="text-xs mt-1 text-danger">{errors[name]}</p>}
    </div>
  );
  return (
    <dialog
      ref={dialog}
      id={id}
      className="modal w-[calc(100%-2rem)] max-w-md p-0"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
    >
      <form method="post" action={action} onSubmit={submit}>
        <div className="px-6 pt-5 pb-4">
          <h3 id={`${id}-title`} className="font-semibold text-foreground">
            {t("Assign discount")}
          </h3>
          <p className="mt-1 text-sm text-foreground-muted">{row.name}</p>
          <div className="mt-4">
            {field(
              "kind",
              t("Kind"),
              <select id={`discount_${row.facilitatorId}_kind`} name="kind" className={control}>
                {kinds.map((kind) => (
                  <option key={kind.value} value={kind.value}>
                    {kind.label}
                  </option>
                ))}
              </select>,
            )}
            {field(
              "value",
              t("Value"),
              <input
                id={`discount_${row.facilitatorId}_value`}
                name="value"
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                required
                className={control}
              />,
            )}
            {field(
              "note",
              t("Note"),
              <textarea
                id={`discount_${row.facilitatorId}_note`}
                name="note"
                rows={3}
                maxLength={255}
                className={control}
              />,
            )}
          </div>
        </div>
        <div className="modal-footer flex justify-end gap-2 border-t border-border px-6 py-3">
          <button type="button" className={secondary} onClick={() => dialog.current?.close()}>
            {t("Cancel")}
          </button>
          <button type="submit" className={`${button} bg-primary text-white hover:opacity-90`}>
            {t("Assign discount")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Django's `panel/discounts/list.html`: the roster, its filter and the assign dialogs. */
export default function Discounts({
  shell,
  chrome,
  rows,
  accreditation,
  accreditations,
  kinds,
  back,
  assign,
}: {
  shell: ShellProps;
  chrome: Chrome;
  rows: DiscountRow[];
  accreditation: string;
  accreditations: Choice[];
  kinds: Choice[];
  back: string;
  /** The facilitator whose dialog the address asks for, as `?assign=<id>` does on Django. */
  assign: number | null;
}) {
  const { t } = translator(shell.locale);
  const base = `/panel/event/${chrome.event.slug}/discounts`;
  const [assigning, setAssigning] = useState<DiscountRow | null>(
    () => rows.find((row) => row.facilitatorId === assign && !row.discount) ?? null,
  );
  const [removing, setRemoving] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const filtered = accreditation !== "";
  const query = filtered ? `&accreditation=${encodeURIComponent(accreditation)}` : "";
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="discounts"
      title={t("Discounts")}
      subtitle={`${chrome.event.name} · ${t("Facilitator discounts")}`}
    >
      {(rows.length > 0 || filtered) && (
        <div className="panel-bleed">
          <div className="flex flex-wrap items-end justify-between gap-2 max-sm:p-3">
            <form method="get" className="w-full sm:w-48 min-w-0">
              <label htmlFor="filter-accreditation" className="block text-sm font-medium mb-1">
                {t("Accreditation")}
              </label>
              <select
                id="filter-accreditation"
                name="accreditation"
                defaultValue={accreditation}
                className={`${control} truncate`}
                onChange={(event) => event.currentTarget.form?.requestSubmit()}
              >
                <option value="">{t("All accreditations")}</option>
                {accreditations.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </form>
            <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
              <button
                type="button"
                className={`${secondary} max-sm:w-full`}
                onClick={() => setSyncing(true)}
              >
                <Icon icon={arrowPathOutline} className="w-4 h-4" />
                <span className="btn-label">{t("Apply agenda")}</span>
              </button>
              <a
                href={`/panel/event/${chrome.event.slug}/settings/discounts/`}
                className={`${secondary} max-sm:w-full`}
              >
                <Icon icon={adjustmentsHorizontalOutline} className="w-4 h-4" />
                <span className="btn-label">{t("Discount rules")}</span>
              </a>
              <a
                href={`${base}/export/${filtered ? `?accreditation=${encodeURIComponent(accreditation)}` : ""}`}
                className={`${secondary} max-sm:w-full`}
              >
                <Icon icon={arrowDownTrayOutline} className="w-4 h-4" />
                <span className="btn-label">{t("Export accreditation sheet")}</span>
              </a>
            </div>
          </div>
        </div>
      )}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-border">
            <thead className="bg-bg-tertiary">
              <tr>
                <th scope="col" className={th}>
                  {t("Facilitator")}
                </th>
                <th scope="col" className={th}>
                  {t("Accreditation type")}
                </th>
                <th scope="col" className={th}>
                  {t("Discount")}
                </th>
                <th scope="col" className={th}>
                  {t("Note")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => (
                <tr key={row.facilitatorId} className="hover:bg-bg-tertiary">
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-foreground">
                    {row.name.length > 50 ? `${row.name.slice(0, 49)}…` : row.name}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                    {row.accreditation}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground">
                    {row.discount ? (
                      <>
                        {row.discount.kind === "percent"
                          ? `${row.discount.value}%`
                          : row.discount.value}
                        {row.discount.fromRules && (
                          <span className="ml-2 inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-bg-tertiary text-foreground-muted">
                            {t("From rules")}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-foreground-muted">{t("None")}</span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-sm text-foreground-muted">{row.discount?.note}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    {row.discount ? (
                      <div className="flex items-center justify-end gap-2">
                        <a
                          href={`${base}/${row.discount.id}/edit/?next=${encodeURIComponent(back)}`}
                          className={secondary}
                        >
                          <Icon icon={pencilSquareOutline} className="w-4 h-4" />
                          <span className="btn-label">{t("Edit")}</span>
                        </a>
                        <button
                          type="button"
                          className={`${button} bg-danger text-white hover:opacity-90`}
                          onClick={() => setRemoving(row.discount?.id ?? null)}
                        >
                          {t("Remove")}
                        </button>
                      </div>
                    ) : (
                      <a
                        href={`?assign=${row.facilitatorId}${query}`}
                        className={secondary}
                        aria-haspopup="dialog"
                        aria-controls={`discount-assign-modal-${row.facilitatorId}`}
                        onClick={(event) => {
                          event.preventDefault();
                          setAssigning(row);
                        }}
                      >
                        {t("Assign")}
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="panel-bleed">
          <div className="card p-8 text-center">
            {filtered ? (
              <>
                <p className="text-foreground-muted mb-4">
                  {t("No facilitators match your filters.")}
                </p>
                <Link href={`${base}/`} className={secondary}>
                  {t("Clear filters")}
                </Link>
              </>
            ) : (
              <p className="text-foreground-muted">{t("No facilitators yet.")}</p>
            )}
          </div>
        </div>
      )}
      {assigning !== null && (
        <AssignDialog
          key={assigning.facilitatorId}
          row={assigning}
          kinds={kinds}
          action={`${base}/${assigning.facilitatorId}/assign/`}
          back={back}
          onClose={() => setAssigning(null)}
          t={t}
        />
      )}
      <ConfirmDialog
        open={syncing}
        message={t(
          "Apply the agenda? Creators with scheduled program get their rule discount, creators left without it lose the creator mark and the discount the rules gave them, and discounts assigned by hand stay untouched.",
        )}
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: t("Apply agenda"),
        }}
        onClose={() => setSyncing(false)}
        onConfirm={() =>
          router.post(`${base}/do/sync`, { next: back }, { onFinish: () => setSyncing(false) })
        }
      />
      <ConfirmDialog
        open={removing !== null}
        message={t("Are you sure you want to remove this discount?")}
        labels={{
          title: t("Please confirm"),
          cancel: t("Cancel"),
          confirm: t("Confirm"),
        }}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing !== null) router.post(`${base}/${removing}/do/delete`, { next: back });
        }}
      />
    </PanelLayout>
  );
}
