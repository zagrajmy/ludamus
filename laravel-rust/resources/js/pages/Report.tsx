import { Form } from "@inertiajs/react";

import type { ReportCategory } from "../generated/ReportCategory";

import { arrowLeftOutline } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { CheckboxField } from "../tessera/Checkbox";
import { Field, FormErrors } from "../tessera/Field";
import { Input } from "../tessera/Input";
import { Select } from "../tessera/Select";
import { Textarea } from "../tessera/Textarea";

/** Django's `report.html`: the notice form, or its receipt once sent. */
export default function Report({
  shell,
  sent,
  url,
  categories,
  staffEmail,
}: {
  shell: ShellProps;
  sent: string | null;
  url: string;
  categories: ReportCategory[];
  staffEmail: string;
}) {
  const { t } = translator(shell.locale);
  if (sent) {
    const [before, after] = t(
      "Its reference is %(reference)s. If you gave an email address, a confirmation is on its way there, and Zagrajmy staff will write to you with the decision.",
    ).split("%(reference)s");
    return (
      <Shell shell={shell}>
        <div className="max-w-xl mx-auto">
          <h1 className="text-2xl font-bold text-foreground">{t("Report sent")}</h1>
          <p className="mt-3 text-foreground-secondary text-pretty">
            {before}
            <strong className="text-foreground">{sent}</strong>
            {after}
          </p>
          <div className="mt-6">
            <Button href="/" variant="secondary" icon={arrowLeftOutline}>
              {t("Back to Home")}
            </Button>
          </div>
        </div>
      </Shell>
    );
  }
  return (
    <Shell shell={shell}>
      <div className="max-w-xl mx-auto">
        <h1 className="text-2xl font-bold text-foreground">{t("Report illegal content")}</h1>
        <div className="mt-3 space-y-2 text-sm text-foreground-secondary text-pretty [&_a]:text-primary [&_a]:underline">
          <p>
            {t(
              "Tell Zagrajmy staff about content here that you believe is illegal. Staff read every report and write back with the decision.",
            )}
          </p>
          <p>{t("If someone is in immediate danger, call 112 first.")}</p>
          <p
            dangerouslySetInnerHTML={{
              __html: t(
                'How reports are decided is set out in the <a href="%(terms_url)s">Terms of Service</a>. Questions go to <a href="mailto:%(staff_email)s">%(staff_email)s</a>.',
                { terms_url: "/terms-of-service/", staff_email: staffEmail },
              ),
            }}
          />
        </div>
        <Form method="post" action="/report/" className="mt-6 space-y-4" data-ph-no-capture="">
          {({ errors }) => (
            <>
              <FormErrors errors={[errors.form]} />
              <Field
                name="url"
                label={t("Address of the content")}
                required
                help={t(
                  "Copy it from your browser's address bar, or use a message's “Copy message link”.",
                )}
                error={errors.url}
              >
                <Input type="url" maxLength={2048} defaultValue={url} />
              </Field>
              <Field
                name="category"
                label={t("What is wrong with it")}
                required
                error={errors.category}
              >
                <Select
                  defaultValue=""
                  options={[
                    { value: "", label: "---------" },
                    ...categories.map(({ value, label }) => ({ value, label })),
                  ]}
                />
              </Field>
              <Field
                name="explanation"
                label={t("Why it is illegal")}
                required
                help={t(
                  "Say what the content shows or says and why you think it breaks the law. On a long page, point to the exact place.",
                )}
                error={errors.explanation}
              >
                <Textarea rows={5} maxLength={5000} />
              </Field>
              <Field name="reporter_name" label={t("Your name")} error={errors.reporter_name}>
                <Input maxLength={255} />
              </Field>
              <Field
                name="reporter_email"
                label={t("Your email")}
                help={t(
                  "We confirm the report and send the decision here. Name and email may be left out only when the report is about the sexual abuse or grooming of a child.",
                )}
                error={errors.reporter_email}
              >
                <Input type="email" />
              </Field>
              <CheckboxField
                name="good_faith"
                label={t(
                  "I am making this report in good faith, and what I wrote is accurate and complete.",
                )}
                value="on"
                required
                error={errors.good_faith}
              />
              <Button className="w-full">{t("Send report")}</Button>
            </>
          )}
        </Form>
      </div>
    </Shell>
  );
}
