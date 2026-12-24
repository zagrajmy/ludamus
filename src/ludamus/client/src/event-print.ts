function getPrintUrl() {
  const link = document.querySelector<HTMLAnchorElement>("[data-event-print]");
  return link?.getAttribute("href") ?? null;
}

function isEditing(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName);
}

function onKeydown(event: KeyboardEvent) {
  const isPrintCombo = (event.metaKey || event.ctrlKey) && (event.key === "p" || event.key === "P");
  if (!isPrintCombo || event.altKey || event.shiftKey) return;
  if (isEditing(event.target)) return;

  const url = getPrintUrl();
  if (!url) return;

  event.preventDefault();
  globalThis.location.assign(url);
}

document.addEventListener("keydown", onKeydown);
