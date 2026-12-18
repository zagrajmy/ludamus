import { Form } from "@inertiajs/react";

import type { ReportCategory } from "../generated/ReportCategory";

import { Icon } from "../components/Icon";
import { arrowLeftOutline } from "../components/icons";
import { RequiredMark } from "../components/RequiredMark";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

const input =
  "w-full border border-border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";
const labelClass = "block text-sm font-medium text-foreground-secondary mb-1";

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  return message ? (
    <p id={`${id}_error`} className="mt-1 text-sm text-danger">
      {message}
    </p>
  ) : null;
}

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
            <a href="/" className="btn btn-secondary">
              <Icon icon={arrowLeftOutline} className="w-4 h-4" />
              <span className="btn-label">{t("Back to Home")}</span>
            </a>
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
          <p>
            {t("Questions go to")} <a href={`mailto:${staffEmail}`}>{staffEmail}</a>.
          </p>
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
                <label htmlFor="id_url" className={labelClass}>
                  {t("Address of the content")}
                  <RequiredMark t={t} />
                </label>
                <input
                  id="id_url"
                  name="url"
                  type="url"
                  required
                  maxLength={2048}
                  defaultValue={url}
                  aria-invalid={errors.url ? true : undefined}
                  aria-describedby="id_url_help"
                  className={input}
                />
                <p id="id_url_help" className="mt-1 text-xs text-foreground-muted">
                  {t(
                    "Copy it from your browser's address bar, or use a message's “Copy message link”.",
                  )}
                </p>
                <FieldError id="id_url" message={errors.url} />
              </div>
              <div>
                <label htmlFor="id_category" className={labelClass}>
                  {t("What is wrong with it")}
                  <RequiredMark t={t} />
                </label>
                <select
                  id="id_category"
                  name="category"
                  required
                  defaultValue=""
                  aria-invalid={errors.category ? true : undefined}
                  className={input}
                >
                  <option value="">---------</option>
                  {categories.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
                <FieldError id="id_category" message={errors.category} />
              </div>
              <div>
                <label htmlFor="id_explanation" className={labelClass}>
                  {t("Why it is illegal")}
                  <RequiredMark t={t} />
                </label>
                <textarea
                  id="id_explanation"
                  name="explanation"
                  rows={5}
                  required
                  maxLength={5000}
                  aria-invalid={errors.explanation ? true : undefined}
                  aria-describedby="id_explanation_help"
                  className={input}
                />
                <p id="id_explanation_help" className="mt-1 text-xs text-foreground-muted">
                  {t(
                    "Say what the content shows or says and why you think it breaks the law. On a long page, point to the exact place.",
                  )}
                </p>
                <FieldError id="id_explanation" message={errors.explanation} />
              </div>
              <div>
                <label htmlFor="id_reporter_name" className={labelClass}>
                  {t("Your name")}
                </label>
                <input
                  id="id_reporter_name"
                  name="reporter_name"
                  type="text"
                  maxLength={255}
                  aria-invalid={errors.reporter_name ? true : undefined}
                  className={input}
                />
                <FieldError id="id_reporter_name" message={errors.reporter_name} />
              </div>
              <div>
                <label htmlFor="id_reporter_email" className={labelClass}>
                  {t("Your email")}
                </label>
                <input
                  id="id_reporter_email"
                  name="reporter_email"
                  type="email"
                  aria-invalid={errors.reporter_email ? true : undefined}
                  aria-describedby="id_reporter_email_help"
                  className={input}
                />
                <p id="id_reporter_email_help" className="mt-1 text-xs text-foreground-muted">
                  {t(
                    "We confirm the report and send the decision here. Name and email may be left out only when the report is about the sexual abuse or grooming of a child.",
                  )}
                </p>
                <FieldError id="id_reporter_email" message={errors.reporter_email} />
              </div>
              <div className="flex items-start gap-3">
                <input
                  id="id_good_faith"
                  name="good_faith"
                  type="checkbox"
                  value="on"
                  required
                  className="mt-1 size-4"
                />
                <label htmlFor="id_good_faith" className="text-sm text-foreground-secondary">
                  {t(
                    "I am making this report in good faith, and what I wrote is accurate and complete.",
                  )}
                </label>
              </div>
              <FieldError id="id_good_faith" message={errors.good_faith} />
              <button type="submit" className="btn btn-primary w-full">
                {t("Send report")}
              </button>
            </>
          )}
        </Form>
      </div>
    </Shell>
  );
}
