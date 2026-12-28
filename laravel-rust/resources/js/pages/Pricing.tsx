import { estimateFees } from "@client/fee-estimate";
import { useState } from "react";

import type { TicketSalesEstimate } from "../generated/TicketSalesEstimate";

import { translator, useT } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Field } from "../tessera/Field";
import { Input } from "../tessera/Input";

type CalculatorProps = {
  platform_bps: number;
  stripe_bps: number;
  stripe_fixed_minor: number;
  price: string;
  tickets: string;
  per_order: string;
  field_errors: Partial<Record<"price" | "tickets" | "per_order", string>>;
  estimate: TicketSalesEstimate | null;
};

type Props = CalculatorProps & {
  shell: ShellProps;
  contact_email: string;
  platform_percent: string;
  stripe_percent: string;
  stripe_fixed: string;
};

function FeeBreakdown(props: CalculatorProps) {
  const { t } = useT();
  const { price, tickets, per_order } = props;
  const [result, setResult] = useState({ errors: props.field_errors, estimate: props.estimate });
  const { errors: field_errors, estimate } = result;
  const update = (form: HTMLFormElement) => {
    setResult(
      estimateFees(
        form,
        {
          platformBps: props.platform_bps,
          stripeBps: props.stripe_bps,
          stripeFixed: props.stripe_fixed_minor,
        },
        t("Enter 0 for free admission or at least %(price)s for a paid ticket.", { price: 2 }),
      ),
    );
  };
  return (
    <section
      id="estimate"
      className="card grid gap-8 p-6 md:grid-cols-2"
      aria-labelledby="fee-breakdown"
    >
      <div className="min-w-0 space-y-4">
        <h2 id="fee-breakdown" className="text-2xl font-bold">
          {t("Fee breakdown")}
        </h2>
        <form
          method="get"
          action="#estimate"
          className="space-y-4"
          noValidate
          onInput={(event) => {
            update(event.currentTarget);
          }}
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <Field name="price" label={t("Price (zł)")} error={field_errors.price} required>
            <Input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.00"
              max="99999.99"
              defaultValue={price}
            />
          </Field>
          <Field name="tickets" label={t("Tickets")} error={field_errors.tickets} required>
            <Input type="number" min="0" max="1000000" defaultValue={tickets} />
          </Field>
          <Field
            name="per_order"
            label={t("Tickets per order")}
            help={t("The last order may have fewer tickets.")}
            error={field_errors.per_order}
            required
          >
            <Input type="number" min="1" max="10" defaultValue={per_order} />
          </Field>
          <noscript>
            <Button variant="secondary">{t("Estimate fees")}</Button>
          </noscript>
        </form>
        <p className="text-sm text-foreground-secondary">
          {t(
            "Zagrajmy’s fee rounds per order. Actual Stripe fees vary by payment method and card country. The estimate excludes taxes.",
          )}
        </p>
      </div>
      {estimate && (
        <dl aria-live="polite" className="min-w-0 space-y-3 self-center tabular-nums">
          {[
            [t("Paid orders"), estimate.orders],
            [t("Ticket revenue"), estimate.gross],
            [t("Zagrajmy fee"), estimate.platform_fee],
            [t("Estimated Stripe fees"), estimate.stripe_fee],
          ].map(([label, amount]) => (
            <div key={label} className="flex flex-wrap justify-between gap-2">
              <dt>{label}</dt>
              <dd>{amount}</dd>
            </div>
          ))}
          <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-4 text-xl font-bold">
            <dt>{t("You keep")}</dt>
            <dd>{estimate.net}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function Question({ title, open, children }: { title: string; open?: boolean; children: string }) {
  return (
    <details open={open} className="py-4">
      <summary className="cursor-pointer font-semibold">{title}</summary>
      <p className="mt-3 text-foreground-secondary">{children}</p>
    </details>
  );
}

function Questions() {
  const { t } = useT();
  return (
    <section aria-labelledby="pricing-questions" className="grid gap-5 md:grid-cols-[1fr_2fr]">
      <h2 id="pricing-questions" className="text-2xl font-bold">
        {t("Pricing questions")}
      </h2>
      <div className="divide-y divide-border border-y border-border">
        <Question title={t("What support is included?")} open>
          {t(
            "We explain features and help configure Zagrajmy for free. Each organization gets a dedicated Discord channel.",
          )}
        </Question>
        <Question title={t("Can we choose how we pay?")} open>
          {t(
            "You can pay a fixed event fee or a share of ticket sales. Either can include hands-on help.",
          )}
        </Question>
        <Question title={t("Can we keep our ticketing system?")}>
          {t(
            "Yes. Technical Partner does not require Zagrajmy ticketing. We work out the connections your convention needs together.",
          )}
        </Question>
        <Question title={t("Can we use a grant-funded budget?")}>
          {t("We can arrange a one-off event payment. Check eligible costs with your funder.")}
        </Question>
        <Question title={t("What determines the fixed fee?")}>
          {t(
            "Convention size, needs, and support. We agree the fee and how we’ll work together before we start.",
          )}
        </Question>
      </div>
    </section>
  );
}

export default function Pricing({
  shell,
  contact_email,
  platform_percent,
  stripe_percent,
  stripe_fixed,
  ...calculator
}: Props) {
  const { t } = translator(shell.locale);
  const eventUrl = "/organize/setup/";
  const eventLabel = t("Create event");
  const freeFeatures = (
    <a href="#free-features" className="underline underline-offset-4">
      {t("All Free features")}
    </a>
  );
  return (
    <Shell shell={shell}>
      <div className="mx-auto w-full max-w-7xl space-y-10 py-8">
        <h1 className="text-4xl font-extrabold tracking-tight text-foreground">{t("Pricing")}</h1>
        <div className="grid gap-4 md:grid-cols-3">
          <section aria-labelledby="free-events" className="card flex min-w-0 flex-col gap-5 p-6">
            <h2 id="free-events" className="text-2xl font-bold">
              {t("Free events")}
            </h2>
            <p className="text-5xl font-bold tracking-tight tabular-nums">0 zł</p>
            <ul id="free-features" className="list-disc space-y-2 pl-5 text-foreground-secondary">
              <li>{t("Programme")}</li>
              <li>{t("Proposals")}</li>
              <li>{t("Signups")}</li>
              <li>{t("Group waiting lists")}</li>
              <li>{t("Venue maps")}</li>
              <li>{t("Print")}</li>
              <li>{t("Free Zagrajmy support")}</li>
              <li>{t("Dedicated Discord channel")}</li>
            </ul>
            <div className="mt-auto pt-3">
              <Button href={eventUrl} variant="secondary" fullWidthMobile>
                {eventLabel}
              </Button>
            </div>
          </section>
          <section aria-labelledby="paid-events" className="card flex min-w-0 flex-col gap-5 p-6">
            <h2 id="paid-events" className="text-2xl font-bold">
              {t("Paid events")}
            </h2>
            <div>
              <p className="text-5xl font-bold tracking-tight tabular-nums">{platform_percent}%</p>
              <p className="mt-2 text-sm text-foreground-secondary">
                {t("Zagrajmy’s standard fee on paid orders.")}
              </p>
            </div>
            <dl className="space-y-1 border-t border-border pt-3 text-sm">
              <dt className="text-foreground-secondary">
                {t("Plus Stripe processing (estimate)")}
              </dt>
              <dd className="font-semibold tabular-nums">
                {t("%(percent)s%% + %(fixed)s per order", {
                  percent: stripe_percent,
                  fixed: stripe_fixed,
                })}
              </dd>
            </dl>
            <ul className="list-disc space-y-2 pl-5 text-foreground-secondary">
              <li>{freeFeatures}</li>
              <li>{t("Sell tickets through Zagrajmy")}</li>
            </ul>
            <div className="mt-auto pt-3">
              <Button href={eventUrl} fullWidthMobile>
                {eventLabel}
              </Button>
            </div>
          </section>
          <section
            aria-labelledby="technical-partner"
            className="flex min-w-0 flex-col gap-5 rounded-2xl bg-warm-900 p-6 text-warm-50"
          >
            <h2 id="technical-partner" className="text-2xl font-bold">
              {t("Technical Partner")}
            </h2>
            <p className="text-warm-200">
              {t("We embed in your organizing team to help make your convention a success.")}
            </p>
            <div>
              <p className="text-3xl font-bold tracking-tight">{t("Let’s talk")}</p>
            </div>
            <ul className="list-disc space-y-2 pl-5 text-warm-200">
              <li>{freeFeatures}</li>
              <li>{t("Build custom software and integrations")}</li>
              <li>{t("Design and build your website")}</li>
            </ul>
            <div className="mt-auto pt-3">
              <Button href={`mailto:${contact_email}`} variant="secondary" fullWidthMobile>
                {t("Tell us about your convention")}
              </Button>
            </div>
          </section>
        </div>
        <FeeBreakdown {...calculator} />
        <Questions />
      </div>
    </Shell>
  );
}
