import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { DiscountRow } from "../../generated/DiscountRow";
import type { ShellProps } from "../../layouts/Shell";

import {
  adjustmentsHorizontalOutline,
  arrowDownTrayOutline,
  arrowPathOutline,
  pencilSquareOutline,
  plusOutline,
  trashOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { ConfirmDialog, Dialog } from "../../tessera/Dialog";
import { Field } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
import { Table } from "../../tessera/Table";
import { Textarea } from "../../tessera/Textarea";

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";
type T = (msgid: string) => string;

/** Django's assign dialog: the `DiscountForm` for one facilitator without a discount. */
function AssignDialog({
  open,
  row,
  kinds,
  action,
  back,
  onClose,
  t,
}: {
  open: boolean;
  row: DiscountRow;
  kinds: Choice[];
  action: string;
  back: string;
  onClose: () => void;
  t: T;
}) {
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const id = `discount-assign-modal-${row.facilitatorId}`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    router.post(
      action,
      { ...data, next: back },
      { preserveScroll: true, preserveState: true, onSuccess: onClose },
    );
  };
  const fieldId = (name: string) => `discount_${row.facilitatorId}_${name}`;
  return (
    <Dialog
      open={open}
      id={id}
      className="w-[calc(100%-2rem)] max-w-md p-0"
      labelledBy={`${id}-title`}
      onClose={onClose}
    >
      <form method="post" action={action} onSubmit={submit}>
        <div className="px-6 pt-5 pb-4">
          <h3 id={`${id}-title`} className="font-semibold text-foreground">
            {t("Assign discount")}
          </h3>
          <p className="mt-1 text-sm text-foreground-muted">{row.name}</p>
          <div className="mt-4">
            <Field name="kind" id={fieldId("kind")} label={t("Kind")} error={errors.kind}>
              <Select options={kinds} />
            </Field>
            <Field name="value" id={fieldId("value")} label={t("Value")} error={errors.value}>
              <Input type="number" inputMode="decimal" step="any" min="0.01" required />
            </Field>
            <Field name="note" id={fieldId("note")} label={t("Note")} error={errors.note}>
              <Textarea rows={3} maxLength={255} />
            </Field>
          </div>
        </div>
        <div className="modal-footer flex justify-end gap-2 border-t border-border px-6 py-3">
          <Button type="button" variant="secondary" fullWidthMobile={false} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button>{t("Assign discount")}</Button>
        </div>
      </form>
    </Dialog>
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
  // NOTE: the dialog keeps the last row while it leaves; its exit motion snapshots it.
  const [assigned, setAssigned] = useState(assigning);
  if (assigning !== null && assigning !== assigned) {
    setAssigned(assigning);
  }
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
              <Label htmlFor="filter-accreditation">{t("Accreditation")}</Label>
              <Select
                id="filter-accreditation"
                name="accreditation"
                defaultValue={accreditation}
                className="truncate"
                onChange={(event) => event.currentTarget.form?.requestSubmit()}
              >
                <option value="">{t("All accreditations")}</option>
                {accreditations.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </Select>
            </form>
            <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
              <Button
                type="button"
                size="sm"
                icon={arrowPathOutline}
                onClick={() => setSyncing(true)}
              >
                {t("Apply agenda")}
              </Button>
              <Button
                href={`/panel/event/${chrome.event.slug}/settings/discounts/`}
                variant="secondary"
                size="sm"
                icon={adjustmentsHorizontalOutline}
                fullWidthMobile
              >
                {t("Discount rules")}
              </Button>
              <Button
                href={`${base}/export/${filtered ? `?accreditation=${encodeURIComponent(accreditation)}` : ""}`}
                variant="secondary"
                size="sm"
                icon={arrowDownTrayOutline}
                fullWidthMobile
              >
                {t("Export accreditation sheet")}
              </Button>
            </div>
          </div>
        </div>
      )}
      {rows.length > 0 ? (
        <Table flush>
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
                      <Button
                        href={`${base}/${row.discount.id}/edit/?next=${encodeURIComponent(back)}`}
                        variant="secondary"
                        size="sm"
                        icon={pencilSquareOutline}
                        fullWidthMobile={false}
                        data-row-action
                      >
                        {t("Edit")}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        icon={trashOutline}
                        fullWidthMobile={false}
                        onClick={() => setRemoving(row.discount?.id ?? null)}
                      >
                        {t("Remove")}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      href={`?assign=${row.facilitatorId}${query}`}
                      variant="secondary"
                      size="sm"
                      icon={plusOutline}
                      fullWidthMobile={false}
                      aria-haspopup="dialog"
                      aria-controls={`discount-assign-modal-${row.facilitatorId}`}
                      onClick={(event) => {
                        event.preventDefault();
                        setAssigning(row);
                      }}
                    >
                      {t("Assign")}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <div className="panel-bleed">
          <div className="card p-8 text-center">
            {filtered ? (
              <>
                <p className="text-foreground-muted mb-4">
                  {t("No facilitators match your filters.")}
                </p>
                <Button href={`${base}/`} visit variant="secondary">
                  {t("Clear filters")}
                </Button>
              </>
            ) : (
              <p className="text-foreground-muted">{t("No facilitators yet.")}</p>
            )}
          </div>
        </div>
      )}
      {assigned !== null && (
        <AssignDialog
          key={assigned.facilitatorId}
          open={assigning !== null}
          row={assigned}
          kinds={kinds}
          action={`${base}/${assigned.facilitatorId}/assign/`}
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
