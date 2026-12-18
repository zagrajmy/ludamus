import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { TicketTypeForm as Form } from "../../generated/TicketTypeForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { required } from "../../components/RequiredMark";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const control =
  "w-full border rounded-lg px-4 py-2 bg-bg-primary focus:outline-none focus:ring-2 focus:ring-primary";

type Errors = Record<string, string | undefined>;

function Field({
  name,
  label,
  help,
  errors,
  children,
}: {
  name: string;
  label: ReactNode;
  help?: string;
  errors: Errors;
  children: (props: {
    id: string;
    name: string;
    className: string;
    "aria-invalid": boolean;
    "aria-describedby"?: string;
  }) => ReactNode;
}) {
  const id = `id_${name}`;
  const error = errors[name];
  const described = [
    error === undefined ? "" : `${id}_error`,
    help === undefined ? "" : `${id}_help`,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-foreground-secondary mb-1">
        {label}
      </label>
      {children({
        id,
        name,
        className: `${control} ${error === undefined ? "border-border" : "border-danger"}`,
        "aria-invalid": error !== undefined,
        "aria-describedby": described === "" ? undefined : described,
      })}
      {error !== undefined && (
        <p id={`${id}_error`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
      {help !== undefined && (
        <p id={`${id}_help`} className="mt-1 text-xs text-foreground-muted">
          {help}
        </p>
      )}
    </div>
  );
}

/** Django's `panel/ticket-type-form.html`: a ticket type's name, price, stock and sale window. */
export default function TicketTypeForm({
  shell,
  chrome,
  form,
}: {
  shell: ShellProps;
  chrome: Chrome;
  form: Form;
}) {
  const { t, tc, n } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/tickets`;
  const action = form.id === null ? `${base}/create/` : `${base}/${form.id}/edit/`;
  const title = form.id === null ? t("Add ticket type") : t("Edit ticket type");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    router.post(action, data, {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const actions = (
    <div className="flex items-center gap-3">
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="ticket-type-form"
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={checkOutline} className="w-4 h-4" />
        <span className="btn-label">{t("Save ticket type")}</span>
      </button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="tickets"
      title={title}
      subtitle={`${chrome.event.name} · ${t("Tickets")}`}
      actions={actions}
    >
      <form
        id="ticket-type-form"
        method="post"
        action={action}
        onSubmit={submit}
        className="panel-bleed max-w-2xl space-y-6"
      >
        <CsrfField />
        <div className="card">
          <div className="card-body space-y-6">
            <Field
              name="name"
              label={required(t, tc("ticket type", "Name"))}
              help={t("What the buyer picks, e.g. “Weekend pass” or “Saturday only”.")}
              errors={errors}
            >
              {(props) => (
                <input type="text" maxLength={120} required defaultValue={form.name} {...props} />
              )}
            </Field>
            <Field
              name="description"
              label={t("Description")}
              help={t("Optional. What the ticket includes.")}
              errors={errors}
            >
              {(props) => (
                <textarea rows={3} maxLength={500} defaultValue={form.description} {...props} />
              )}
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <Field name="price" label={required(t, t("Price (zł)"))} errors={errors}>
                {(props) => (
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="2.00"
                    max="99999.99"
                    required
                    defaultValue={form.price}
                    {...props}
                  />
                )}
              </Field>
              <Field
                name="quantity"
                label={t("Tickets available")}
                help={t("Leave empty to sell without a limit.")}
                errors={errors}
              >
                {(props) => (
                  <input
                    type="number"
                    min="1"
                    max="1000000"
                    defaultValue={form.quantity}
                    {...props}
                  />
                )}
              </Field>
            </div>
            {form.sold > 0 && (
              <p className="text-sm text-foreground-muted">
                {n(
                  "%(counter)s ticket of this type is already sold. A new price applies only to tickets bought from now on.",
                  "%(counter)s tickets of this type are already sold. A new price applies only to tickets bought from now on.",
                  form.sold,
                  { counter: form.sold },
                )}
              </p>
            )}
          </div>
        </div>
        <div className="card">
          <div className="card-body">
            <h2 className="text-lg font-semibold text-foreground mb-6">{t("When it's on sale")}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <Field
                name="sales_start"
                label={t("Sales open")}
                help={t("Leave empty to start selling right away.")}
                errors={errors}
              >
                {(props) => (
                  <input type="datetime-local" defaultValue={form.salesStart} {...props} />
                )}
              </Field>
              <Field
                name="sales_end"
                label={t("Sales close")}
                help={t("Leave empty to sell until the event ends.")}
                errors={errors}
              >
                {(props) => <input type="datetime-local" defaultValue={form.salesEnd} {...props} />}
              </Field>
            </div>
          </div>
        </div>
      </form>
    </PanelLayout>
  );
}
