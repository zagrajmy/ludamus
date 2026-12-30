import { closeModal, openModal } from "./modal";

declare const takeHeldSubmit: () => {
  form: HTMLFormElement;
  submitter: HTMLElement | null;
} | null;

const CONFIRM_DIALOG_ID = "confirm-dialog";

let pendingConfirm: (() => void) | null = null;

const getConfirmDialog = () => {
  const element = document.getElementById(CONFIRM_DIALOG_ID);
  return element instanceof HTMLDialogElement ? element : null;
};

interface ConfirmOptions {
  icon?: string | null;
  option?: string | null;
  title?: string | null;
  variant?: string | null;
}

const confirmOptions = (dataset: DOMStringMap) => ({
  icon: dataset.confirmIcon,
  option: dataset.confirmOption,
  title: dataset.confirmTitle,
  variant: dataset.confirmVariant,
});

const getOptionInput = () => {
  const element = document.getElementById("confirm-dialog-option");
  return element instanceof HTMLInputElement ? element : null;
};

const offerOption = (dialog: HTMLDialogElement, label: string) => {
  const row = dialog.querySelector<HTMLElement>("[data-confirm-option]");
  const input = getOptionInput();
  if (!row || !input) return;
  row.hidden = !label;
  input.checked = false;
  row.querySelector("[data-confirm-option-label]")?.replaceChildren(label);
};

const postOption = (form: HTMLFormElement) => {
  const name = form.dataset.confirmOptionName;
  if (!name) return;
  form.querySelector(`input[type="hidden"][name="${CSS.escape(name)}"]`)?.remove();
  if (!getOptionInput()?.checked) return;
  const field = document.createElement("input");
  field.type = "hidden";
  field.name = name;
  field.value = "on";
  form.append(field);
};

export const requestConfirm = (
  message: string,
  acceptLabel: string | null,
  run: () => void,
  options: ConfirmOptions = {},
) => {
  const text = message
    .replaceAll(String.raw`\n`, "\n")
    .split("\n")
    .map((line) => line.replace(/ (\S+)$/u, `${String.fromCodePoint(160)}$1`))
    .join("\n");

  const dialog = getConfirmDialog();
  if (!dialog) {
    if (globalThis.confirm(text)) run();
    return;
  }

  const messageEl = dialog.querySelector("[data-confirm-message]");
  if (messageEl) messageEl.textContent = text;

  const titleEl = dialog.querySelector<HTMLElement>("[data-confirm-title]");
  if (titleEl) {
    titleEl.dataset.defaultTitle ??= (titleEl.textContent ?? "").trim();
    titleEl.textContent = options.title || titleEl.dataset.defaultTitle;
  }

  const primary = options.variant === "primary";

  const acceptEl = dialog.querySelector<HTMLElement>("[data-confirm-accept]");
  if (acceptEl) {
    acceptEl.dataset.defaultLabel ??= (acceptEl.textContent ?? "").trim();
    acceptEl.textContent = acceptLabel || acceptEl.dataset.defaultLabel;
    acceptEl.classList.toggle("btn-primary", primary);
    acceptEl.classList.toggle("btn-danger", !primary);
  }

  const iconSlot = dialog.querySelector<HTMLElement>("[data-confirm-icon-slot]");
  if (iconSlot) {
    iconSlot.classList.toggle("text-primary", primary);
    iconSlot.classList.toggle("text-danger", !primary);
    const icons = [...iconSlot.querySelectorAll<HTMLElement>("[data-confirm-icon]")];
    const wanted = icons.find((icon) => icon.dataset.confirmIcon === options.icon) ?? icons[0];
    for (const icon of icons) icon.hidden = icon !== wanted;
  }

  offerOption(dialog, options.option ?? "");

  pendingConfirm = run;
  openModal(CONFIRM_DIALOG_ID, { updateUrl: false });
};

const confirmedForms = new WeakSet<HTMLFormElement>();

document.addEventListener(
  "submit",
  (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;

    const message = form.dataset.confirm;
    if (!message) return;

    if (confirmedForms.has(form)) {
      confirmedForms.delete(form);
      return;
    }

    event.preventDefault();
    const submitter = event instanceof SubmitEvent ? event.submitter : null;
    requestConfirm(
      message,
      form.dataset.confirmAction ?? null,
      () => {
        postOption(form);
        confirmedForms.add(form);
        form.requestSubmit(submitter);
      },
      confirmOptions(form.dataset),
    );
  },
  true,
);

document.addEventListener(
  "click",
  (event) => {
    const { target } = event;
    if (!(target instanceof Element)) return;

    const link = target.closest("a[data-confirm]");
    if (!(link instanceof HTMLAnchorElement)) return;

    const message = link.dataset.confirm;
    if (!message) return;

    event.preventDefault();
    requestConfirm(
      message,
      link.dataset.confirmAction ?? null,
      () => {
        globalThis.location.assign(link.href);
      },
      confirmOptions(link.dataset),
    );
  },
  true,
);

document.addEventListener("click", (event) => {
  const { target } = event;
  if (!(target instanceof Element)) return;
  if (!target.closest("[data-confirm-accept]")) return;

  const confirmed = pendingConfirm;
  pendingConfirm = null;
  closeModal(CONFIRM_DIALOG_ID, { updateUrl: false });
  confirmed?.();
});

getConfirmDialog()?.addEventListener("close", () => {
  pendingConfirm = null;
});

const heldSubmit = takeHeldSubmit();
heldSubmit?.form.requestSubmit(heldSubmit.submitter);
