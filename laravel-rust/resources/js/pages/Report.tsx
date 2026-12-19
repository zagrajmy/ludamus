import { Form } from "@inertiajs/react";

import type { ReportCategory } from "../generated/ReportCategory";

import { arrowLeftOutline } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Checkbox } from "../tessera/Checkbox";
import { FieldError, FieldScope, HelpText } from "../tessera/Field";
import { Input } from "../tessera/Input";
import { Label } from "../tessera/Label";
import { Select } from "../tessera/Select";
import { Textarea } from "../tessera/Textarea";

// NOTE: Django's `report.html` writes these controls by hand, so their classes are the look.
const input =
  "w-full border border-border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";
const labelClass = "block text-sm font-medium text-foreground-secondary mb-1";
const helpClass = "mt-1 text-xs text-foreground-muted";
const errorClass = "mt-1 text-sm text-danger";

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
            <Button href="/" variant="secondary" size="btn" icon={arrowLeftOutline}>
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
        <Form method="post" action="/report/" className="mt-6 space-y-4">
          {({ errors }) => (
            <>
              {errors.form && (
                <p className="text-sm text-danger" role="alert">
                  {errors.form}
                </p>
              )}
              <div>
                <FieldScope
                  name="url"
                  error={errors.url}
                  help={t(
                    "Copy it from your browser's address bar, or use a message's “Copy message link”.",
                  )}
                >
                  <Label bare required className={labelClass}>
                    {t("Address of the content")}
                  </Label>
                  <Input
                    bare
                    className={input}
                    type="url"
                    required
                    maxLength={2048}
                    defaultValue={url}
                  />
                  <HelpText bare className={helpClass} />
                  <FieldError bare className={errorClass} />
                </FieldScope>
              </div>
              <div>
                <FieldScope name="category" error={errors.category}>
                  <Label bare required className={labelClass}>
                    {t("What is wrong with it")}
                  </Label>
                  <Select bare className={input} required defaultValue="">
                    <option value="">---------</option>
                    {categories.map((category) => (
                      <option key={category.value} value={category.value}>
                        {category.label}
                      </option>
                    ))}
                  </Select>
                  <FieldError bare className={errorClass} />
                </FieldScope>
              </div>
              <div>
                <FieldScope
                  name="explanation"
                  error={errors.explanation}
                  help={t(
                    "Say what the content shows or says and why you think it breaks the law. On a long page, point to the exact place.",
                  )}
                >
                  <Label bare required className={labelClass}>
                    {t("Why it is illegal")}
                  </Label>
                  <Textarea bare className={input} rows={5} required maxLength={5000} />
                  <HelpText bare className={helpClass} />
                  <FieldError bare className={errorClass} />
                </FieldScope>
              </div>
              <div>
                <FieldScope name="reporter_name" error={errors.reporter_name}>
                  <Label bare className={labelClass}>
                    {t("Your name")}
                  </Label>
                  <Input bare className={input} maxLength={255} />
                  <FieldError bare className={errorClass} />
                </FieldScope>
              </div>
              <div>
                <FieldScope
                  name="reporter_email"
                  error={errors.reporter_email}
                  help={t(
                    "We confirm the report and send the decision here. Name and email may be left out only when the report is about the sexual abuse or grooming of a child.",
                  )}
                >
                  <Label bare className={labelClass}>
                    {t("Your email")}
                  </Label>
                  <Input bare className={input} type="email" />
                  <HelpText bare className={helpClass} />
                  <FieldError bare className={errorClass} />
                </FieldScope>
              </div>
              <FieldScope name="good_faith" error={errors.good_faith}>
                <div className="flex items-start gap-3">
                  <Checkbox bare className="mt-1 size-4" value="on" required />
                  <Label bare className="text-sm text-foreground-secondary">
                    {t(
                      "I am making this report in good faith, and what I wrote is accurate and complete.",
                    )}
                  </Label>
                </div>
                <FieldError bare className={errorClass} />
              </FieldScope>
              <Button size="btn" className="w-full">
                {t("Send report")}
              </Button>
            </>
          )}
        </Form>
      </div>
    </Shell>
  );
}
