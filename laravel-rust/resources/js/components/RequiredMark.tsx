/** Django's required-field marker (`components/form-field.html`): a star for the eye, and the
 * word for the label's accessible name. */
export function RequiredMark({ t }: { t: (msgid: string) => string }) {
  return (
    <>
      {" "}
      <span className="text-danger" aria-hidden="true">
        *
      </span>
      <span className="sr-only">{t("(required)")}</span>
    </>
  );
}

/** A label with the marker after it, for a field component that takes its label whole. */
export function required(t: (msgid: string) => string, label: string) {
  return (
    <>
      {label}
      <RequiredMark t={t} />
    </>
  );
}
