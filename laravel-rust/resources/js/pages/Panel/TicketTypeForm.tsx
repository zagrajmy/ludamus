import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { TicketTypeForm as Form } from "../../generated/TicketTypeForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Field, FormErrors } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Textarea } from "../../tessera/Textarea";

type Errors = Record<string, string | undefined>;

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
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button form="ticket-type-form" icon={checkOutline} disabled={busy}>
        {t("Save ticket type")}
      </Button>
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
        <FormErrors errors={[errors.__all__]} />
        <div className="card">
          <div className="card-body space-y-6">
            <Field
              name="name"
              label={tc("ticket type", "Name")}
              help={t("What the buyer picks, e.g. “Weekend pass” or “Saturday only”.")}
              error={errors.name}
              required
            >
              <Input maxLength={120} defaultValue={form.name} />
            </Field>
            <Field
              name="description"
              label={t("Description")}
              help={t("Optional. What the ticket includes.")}
              error={errors.description}
            >
              <Textarea rows={3} maxLength={500} defaultValue={form.description} />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <Field name="price" label={t("Price (zł)")} error={errors.price} required>
                <Input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="2.00"
                  max="99999.99"
                  defaultValue={form.price}
                />
              </Field>
              <Field
                name="quantity"
                label={t("Tickets available")}
                help={t("Leave empty to sell without a limit.")}
                error={errors.quantity}
              >
                <Input type="number" min="1" max="1000000" defaultValue={form.quantity} />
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
                error={errors.sales_start}
              >
                <Input type="datetime-local" defaultValue={form.salesStart} />
              </Field>
              <Field
                name="sales_end"
                label={t("Sales close")}
                help={t("Leave empty to sell until the event ends.")}
                error={errors.sales_end}
              >
                <Input type="datetime-local" defaultValue={form.salesEnd} />
              </Field>
            </div>
          </div>
        </div>
      </form>
    </PanelLayout>
  );
}
