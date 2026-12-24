const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const dropDescription = (element: HTMLElement, id: string) => {
  const rest = (element.getAttribute("aria-describedby") ?? "")
    .split(/\s+/u)
    .filter((each) => each !== "" && each !== id);
  element.setAttribute("aria-describedby", rest.join(" "));
  if (rest.length === 0) element.removeAttribute("aria-describedby");
};

const clearServerError = (input: HTMLInputElement) => {
  const error = document.getElementById(`${input.id}_error`);
  if (error?.dataset.dropzoneError === undefined) return;
  error.remove();
  input.setAttribute("aria-invalid", "false");
  dropDescription(input, error.id);
};

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

const takeDrops = (area: HTMLElement, input: HTMLInputElement) => {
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

const captionOf = (files: readonly File[]) => {
  const rest = files.length > 1 ? ` +${files.length - 1}` : "";
  const total = files.reduce((sum, one) => sum + one.size, 0);
  return { name: `${files[0]?.name ?? ""}${rest}`, size: formatBytes(total) };
};

const isPreviewable = (input: HTMLInputElement, file: File) => {
  const accepted = new Set(input.accept.split(",").map((each) => each.trim()));
  return accepted.has(file.type) || accepted.has("image/*");
};

const previewer = (image: HTMLImageElement | null) => {
  let url: string | null = null;
  const clear = () => {
    if (url) URL.revokeObjectURL(url);
    url = null;
    image?.removeAttribute("src");
  };
  const show = (file: File) => {
    clear();
    if (!image) return false;
    url = encodeURI(URL.createObjectURL(file));
    image.src = url;
    return true;
  };
  return { clear, show };
};

const setText = (elements: Iterable<HTMLElement>, text: string) => {
  for (const element of elements) element.textContent = text;
};

const initDropzone = (label: HTMLLabelElement) => {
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
      if (clearFlag) clearFlag.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
};

const initDropzones = (root: ParentNode = document) => {
  for (const label of root.querySelectorAll<HTMLLabelElement>("[data-dropzone]")) {
    initDropzone(label);
  }
};

initDropzones();

document.body.addEventListener("htmx:afterSwap", (event) => {
  const { target } = event;
  initDropzones(target instanceof Element ? target : document);
});
