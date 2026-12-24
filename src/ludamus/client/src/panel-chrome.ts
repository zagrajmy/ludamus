import { attempt } from "./attempt";
import { closestTarget, eventDetail } from "./dom";

const toggleSidebar = () => {
  document.getElementById("sidebar")?.classList.toggle("-translate-x-full");
  document.getElementById("sidebarOverlay")?.classList.toggle("hidden");
};

const isSidebarOpen = () =>
  document.getElementById("sidebarOverlay")?.classList.contains("hidden") === false;

const toggleFold = () => {
  const html = document.documentElement;
  const folded = html.toggleAttribute("data-folded");
  attempt(() => localStorage.setItem("panel-sidebar-folded", folded ? "1" : "0"));
};

const categoryOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-cat]")?.dataset.cat;

const setExpanded = (header: HTMLElement, cat: string) => {
  const collapsed = document.documentElement.classList.contains(`catc-${cat}`);
  header.setAttribute("aria-expanded", String(!collapsed));
};

const toggleCategory = (el: HTMLElement) => {
  const cat = categoryOf(el);
  if (!cat) return;
  const collapsed = document.documentElement.classList.toggle(`catc-${cat}`);
  setExpanded(el, cat);
  attempt(() => localStorage.setItem(`panel-cat-${cat}`, collapsed ? "1" : "0"));
};

const syncCategoryHeaders = () => {
  for (const header of document.querySelectorAll<HTMLElement>('[data-action="toggle-category"]')) {
    const cat = categoryOf(header);
    if (cat) setExpanded(header, cat);
  }
};

const switchEvent = (select: HTMLSelectElement) => {
  const url = select.selectedOptions[0]?.dataset.url;
  if (url) globalThis.location.assign(url);
};

document.addEventListener("click", (e) => {
  const el = closestTarget(e, "[data-action]");
  if (!el) return;
  switch (el.dataset.action) {
    case "toggle-category":
      toggleCategory(el);
      break;
    case "toggle-fold":
      toggleFold();
      break;
    case "toggle-sidebar":
      toggleSidebar();
      break;
    default:
      break;
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && isSidebarOpen()) toggleSidebar();
});

document.addEventListener("change", (e) => {
  const el = closestTarget(e, "[data-action]");
  if (!el) return;
  switch (el.dataset.action) {
    case "switch-event":
      if (el instanceof HTMLSelectElement) switchEvent(el);
      break;
    default:
      break;
  }
});

document.body.addEventListener("htmx:afterRequest", (e) => {
  const el = closestTarget(e, "[data-refresh-url]");
  if (!el || !eventDetail(e)?.successful) return;
  const url = el.dataset.refreshUrl;
  const target = el.dataset.refreshTarget;
  if (!url || !target) return;
  htmx.ajax("GET", url, { swap: "outerHTML", target });
});

syncCategoryHeaders();
