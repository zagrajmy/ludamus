/**
 * The four names the cover designer takes from Django's `modal.ts`, on a plain
 * `<dialog>`. Django's module also syncs modals with the URL and history and
 * morphs session cards; the designer asks for none of that (`updateUrl: false`),
 * and here the shell owns its own dialogs, so only these are carried over.
 */
const MODAL_CLOSING = "modal:closing";

const dialogOf = (id: string): HTMLDialogElement | null => {
  const element = document.getElementById(id);
  return element instanceof HTMLDialogElement ? element : null;
};

const closeModal = (id: string, _options: { updateUrl?: boolean } = {}): void => {
  const dialog = dialogOf(id);
  if (!dialog?.open) return;
  dialog.dispatchEvent(new Event(MODAL_CLOSING));
  dialog.close();
};

const wired = new WeakSet<HTMLDialogElement>();

const openModal = async (id: string, _options: { updateUrl?: boolean } = {}): Promise<void> => {
  const dialog = dialogOf(id);
  if (!dialog || dialog.open) return;
  if (!wired.has(dialog)) {
    wired.add(dialog);
    // Escape closes through closeModal, so the designer hears it leave.
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeModal(id);
    });
  }
  dialog.showModal();
};

/** `[data-modal-close="<dialog id>"]` buttons close their dialog. */
const wireCloseButtons = (root: ParentNode): void => {
  for (const trigger of root.querySelectorAll<HTMLElement>("[data-modal-close]")) {
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      closeModal(trigger.dataset.modalClose ?? "");
    });
  }
};

export { closeModal, MODAL_CLOSING, openModal, wireCloseButtons };
