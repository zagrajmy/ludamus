import { estimateFees } from "./fee-estimate";

const form = document.querySelector<HTMLFormElement>("#estimate form");
const breakdown = document.querySelector<HTMLDListElement>("#estimate dl");
const feedback = form?.querySelector<HTMLElement>('[role="alert"]');

if (form && breakdown && feedback) {
  const rates = {
    platformBps: Math.round(Number(form.dataset.platform) * 100),
    stripeBps: Math.round(Number(form.dataset.stripe) * 100),
    stripeFixed: Number(form.dataset.fixed),
  };
  form.querySelector<HTMLInputElement>('[name="price"]')?.setAttribute("step", "0.01");
  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("input", () => {
    const { errors, estimate } = estimateFees(form, rates, form.dataset.minimum ?? "");
    for (const error of form.querySelectorAll<HTMLElement>("p.text-danger:not([role])")) {
      error.hidden = true;
    }
    for (const input of form.querySelectorAll("input")) {
      input.setAttribute("aria-invalid", String(input.name in errors));
    }
    feedback.textContent = Object.values(errors).join(" ");
    feedback.hidden = !feedback.textContent;
    breakdown.hidden = !estimate;
    if (!estimate) return;
    for (const [field, value] of Object.entries(estimate)) {
      const output = breakdown.querySelector(`[data-amount="${field}"]`);
      if (output) output.textContent = String(value);
    }
  });
}
