import { translator, type Translate } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

type Step = "category" | "personal" | "details" | "review";

type Field = {
  name: string;
  label: string;
  kind: string;
  helpText: string;
  isRequired: boolean;
  isPublic: boolean;
  options: { label: string; value: string }[];
};

type Props = {
  shell: ShellProps;
  event: { name: string; slug: string };
  description: string;
  steps: Step[];
  step: Step;
  categories: { id: number; name: string; description: string }[];
  fields: Field[];
  contactEmail: string;
  loginUrl: string | null;
};

const control =
  "w-full px-4 py-2 text-sm rounded-lg border border-border bg-bg-secondary text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-2 focus:ring-primary";

function stepLabel(t: Translate, step: Step) {
  switch (step) {
    case "category":
      return t.t("Category");
    case "personal":
      return t.t("Your info");
    case "details":
      return t.tc("wizard step", "Session");
    default:
      return t.t("Review");
  }
}

/** Django's `_stepper.html`: numbered dots joined by a line, the current one ringed. */
function Stepper({ t, steps, current }: { t: Translate; steps: Step[]; current: Step }) {
  const at = steps.indexOf(current);
  return (
    <nav aria-label={t.t("Proposal progress")} className="mb-6">
      <ol className="grid w-fit max-w-full mx-auto grid-flow-col auto-cols-[minmax(0,1fr)]">
        {steps.map((step, index) => {
          const done = index < at;
          const isCurrent = index === at;
          return (
            <li
              key={step}
              className="flex flex-col items-center relative px-2"
              aria-current={isCurrent ? "step" : undefined}
            >
              {index > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-4 h-0.5 -translate-y-1/2 left-[calc(-50%+1.25rem)] right-[calc(50%+1.25rem)] ${done || isCurrent ? "bg-primary" : "bg-border"}`}
                />
              )}
              <span
                className={`relative z-10 flex items-center justify-center w-8 h-8 rounded-full border-2 text-xs font-semibold ${done || isCurrent ? "bg-primary border-primary text-white" : "bg-bg-secondary border-border text-foreground-muted"} ${isCurrent ? "ring-4 ring-primary/20" : ""}`}
              >
                {done ? "✓" : index + 1}
              </span>
              <span
                className={`mt-2 text-center text-xs sm:text-sm leading-tight ${isCurrent ? "text-foreground font-medium" : done ? "text-foreground" : "text-foreground-muted"}`}
              >
                {stepLabel(t, step)}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function PersonalField({ field }: { field: Field }) {
  const id = `id_${field.name}`;
  const label = (
    <label htmlFor={id} className="block text-sm font-medium text-foreground-secondary mb-1">
      {field.label}
      {field.isPublic && <span aria-hidden="true"> 👁</span>}
    </label>
  );
  const help = field.helpText ? (
    <p className="text-xs text-foreground-muted mt-1">{field.helpText}</p>
  ) : null;
  if (field.kind === "checkbox") {
    return (
      <div>
        <div className="flex items-center gap-2">
          <input id={id} name={field.name} type="checkbox" className="size-4" />
          {label}
        </div>
        {help}
      </div>
    );
  }
  return (
    <div>
      {label}
      {field.kind === "select" ? (
        <select
          id={id}
          name={field.name}
          required={field.isRequired}
          className={control}
          defaultValue=""
        >
          <option value="">—</option>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          name={field.name}
          type="text"
          required={field.isRequired}
          className={control}
        />
      )}
      {help}
    </div>
  );
}

/** The wizard's first step as Django renders it on `GET …/session/propose/`. */
export default function Propose(props: Props) {
  const translate = translator(props.shell.locale);
  const { t } = translate;
  const nav = (
    <div className="flex justify-end pt-6">
      <button type="submit" className="btn btn-primary">
        {t("Continue")} →
      </button>
    </div>
  );
  return (
    <Shell shell={props.shell}>
      <h1 className="text-2xl sm:text-3xl font-bold text-foreground mb-2">
        {t("Propose Session")}
      </h1>
      <p className="text-foreground-muted mb-6">
        {t("Submit a session proposal for")} {props.event.name}
      </p>
      <div id="wizard-content" className="card card-body max-w-2xl mx-auto w-full">
        {props.description && (
          <p className="mb-6 text-sm text-foreground-secondary">{props.description}</p>
        )}
        <Stepper t={translate} steps={props.steps} current={props.step} />
        {props.step === "category" && (
          <form method="post" action={`/event/${props.event.slug}/session/propose/parts/category`}>
            <h2 className="text-lg font-semibold mb-1">{t("What would you like to propose?")}</h2>
            <p className="text-sm text-foreground-muted mb-5">
              {t("Choose the type of session you want to run.")}
            </p>
            <div className="space-y-3">
              {props.categories.map((category) => (
                <label key={category.id} className="block cursor-pointer">
                  <input
                    type="radio"
                    name="category_id"
                    value={category.id}
                    className="peer sr-only"
                  />
                  <div className="border-2 border-border rounded-xl p-5 transition-colors peer-checked:border-primary peer-checked:bg-primary/5 hover:border-primary/50">
                    <div className="font-medium text-foreground">{category.name}</div>
                    {category.description && (
                      <div className="text-sm text-foreground-muted mt-0.5">
                        {category.description}
                      </div>
                    )}
                  </div>
                </label>
              ))}
            </div>
            {nav}
          </form>
        )}
        {props.step === "personal" && (
          <form method="post" action={`/event/${props.event.slug}/session/propose/parts/personal`}>
            {props.loginUrl && (
              <div className="mb-4">
                <h2 className="font-semibold mb-1">{t("Have an account?")}</h2>
                <p className="mb-2 text-sm text-foreground-muted">
                  {t(
                    "Log in to save your details across submissions, track your proposals, and skip re-entering personal data next time.",
                  )}
                </p>
                <a href={props.loginUrl} className="btn btn-primary">
                  {t("Log in")}
                </a>
              </div>
            )}
            <h2 className="text-lg font-semibold mb-1">{t("Your Information")}</h2>
            <p className="text-sm text-foreground-muted mb-5">
              {t("Your details — private by default. An 👁 marks what attendees will see.")}
            </p>
            <div className="space-y-6">
              <div>
                <label
                  htmlFor="id_contact_email"
                  className="block text-sm font-medium text-foreground-secondary mb-1"
                >
                  {t("Contact Email")}
                  <span className="text-danger" aria-hidden="true">
                    {" "}
                    *
                  </span>
                  <span className="sr-only">{t("(required)")}</span>
                </label>
                <input
                  type="email"
                  name="contact_email"
                  id="id_contact_email"
                  defaultValue={props.contactEmail}
                  className={control}
                  placeholder={t("Email address for notifications about this proposal")}
                  required
                />
                <p className="text-xs text-foreground-muted mt-1">
                  {t("We'll use this email to notify you about your proposal status.")}
                </p>
              </div>
              {props.fields.map((field) => (
                <PersonalField key={field.name} field={field} />
              ))}
            </div>
            {nav}
          </form>
        )}
      </div>
      <p className="max-w-2xl mx-auto mt-6 text-sm text-center text-foreground-muted">
        {t(
          "Proposals are reviewed by organizers. You'll be notified when yours is accepted and added to the agenda.",
        )}
      </p>
    </Shell>
  );
}
