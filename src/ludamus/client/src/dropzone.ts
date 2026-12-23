const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** Takes one id out of an element's description, keeping any others it has. */
const dropDescription = (element: HTMLElement, id: string): void => {
  const rest = (element.getAttribute("aria-describedby") ?? "")
    .split(/\s+/u)
    .filter((each) => each !== "" && each !== id);
  element.setAttribute("aria-describedby", rest.join(" "));
  if (rest.length === 0) element.removeAttribute("aria-describedby");
};

/** A server error was about the file that went up; a new choice leaves it behind. */
const clearServerError = (input: HTMLInputElement): void => {
  const error = document.getElementById(`${input.id}_error`);
  if (error?.dataset.dropzoneError === undefined) return;
  error.remove();
  input.setAttribute("aria-invalid", "false");
  dropDescription(input, error.id);
};

const carriesFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes("Files") ?? false;

/** A file dropped anywhere in the area is the input's, over a text field too. */
const takeDrops = (area: HTMLElement, input: HTMLInputElement): void => {
  area.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    area.dataset.dragging = "";
  });
  area.addEventListener("dragleave", (event) => {
    if (event.relatedTarget instanceof Node && area.contains(event.relatedTarget)) return;
    delete area.dataset.dragging;
  });
  area.addEventListener("drop", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    delete area.dataset.dragging;
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

const captionOf = (files: readonly File[]): { name: string; size: string } => {
  // A multi-file input previews the first file and counts the rest, so the
  // caption says how much is going up rather than naming one of several.
  const rest = files.length > 1 ? ` +${files.length - 1}` : "";
  const total = files.reduce((sum, one) => sum + one.size, 0);
  return { name: `${files[0]?.name ?? ""}${rest}`, size: formatBytes(total) };
};

/**
 * Whether the browser can show the file as the input's image. Reads the
 * accepted formats off the input rather than restating them, so an
 * about-to-be-rejected file (e.g. GIF) doesn't get a misleading preview.
 */
const isPreviewable = (input: HTMLInputElement, file: File): boolean => {
  const accepted = new Set(input.accept.split(",").map((each) => each.trim()));
  return accepted.has(file.type) || accepted.has("image/*");
};

/** Shows one file at a time in the image, and lets go of the one before. */
const previewer = (image: HTMLImageElement | null) => {
  let url: string | null = null;
  const clear = (): void => {
    if (url) URL.revokeObjectURL(url);
    url = null;
    image?.removeAttribute("src");
  };
  const show = (file: File): boolean => {
    clear();
    if (!image) return false;
    const objectUrl = URL.createObjectURL(file);
    // `createObjectURL` only ever returns a `blob:` URL, so this guard is
    // not reachable at runtime — it exists as an explicit taint barrier so
    // static analysis (CodeQL) can see the value reaching `img.src` is a
    // same-origin blob and not a user-controlled URL.
    if (!objectUrl.startsWith("blob:")) {
      URL.revokeObjectURL(objectUrl);
      return false;
    }
    url = objectUrl;
    image.src = objectUrl;
    return true;
  };
  return { clear, show };
};

const setText = (elements: Iterable<HTMLElement>, text: string): void => {
  for (const element of elements) element.textContent = text;
};

const initDropzone = (label: HTMLLabelElement): void => {
  // Idempotent: a label may be re-scanned after an HTMX swap.
  if (label.dataset.dropzoneReady === "1") return;
  label.dataset.dropzoneReady = "1";
  const input = label.querySelector<HTMLInputElement>("[data-dropzone-input]");
  const nameEls = label.querySelectorAll<HTMLElement>("[data-dropzone-name]");
  const sizeEls = label.querySelectorAll<HTMLElement>("[data-dropzone-size]");
  const preview = previewer(label.querySelector<HTMLImageElement>("[data-dropzone-preview]"));
  const clearBtns = label.querySelectorAll<HTMLButtonElement>("[data-dropzone-clear]");
  const clearFlag = label.querySelector<HTMLInputElement>("[data-dropzone-clear-flag]");
  if (!input || nameEls.length === 0 || sizeEls.length === 0) return;

  const area = label.closest<HTMLElement>("[data-dropzone-area]");
  if (area) takeDrops(area, input);

  input.addEventListener("change", () => {
    clearServerError(input);
    preview.clear();
    const files = [...(input.files ?? [])];
    const [file] = files;
    if (!file) {
      label.dataset.state = "empty";
      return;
    }
    // A fresh selection cancels any pending removal of the stored file.
    if (clearFlag) clearFlag.checked = false;
    const caption = captionOf(files);
    setText(nameEls, caption.name);
    setText(sizeEls, caption.size);
    const shown = isPreviewable(input, file) && preview.show(file);
    label.dataset.state = shown ? "image" : "file";
  });

  for (const clearBtn of clearBtns) {
    clearBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      input.value = "";
      // Signal removal of the already-stored file on the next submit.
      if (clearFlag) clearFlag.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
};

const initDropzones = (root: ParentNode = document): void => {
  for (const label of root.querySelectorAll<HTMLLabelElement>("[data-dropzone]")) {
    initDropzone(label);
  }
};

initDropzones();

// This module evaluates once, so dropzones swapped in later (the propose
// wizard's review step) never run it. Re-scan swapped-in content instead.
document.body.addEventListener("htmx:afterSwap", (event) => {
  const { target } = event as CustomEvent;
  initDropzones(target instanceof Element ? target : document);
});
