import { closestTarget } from "./dom";

function activateTab(trigger: HTMLElement) {
  const tablist = trigger.closest(".tab-list");
  if (!tablist) return;

  const panelId = trigger.getAttribute("aria-controls");
  if (!panelId) return;

  for (const t of tablist.querySelectorAll(".tab-trigger")) {
    t.setAttribute("aria-selected", "false");
    t.setAttribute("tabindex", "-1");
    const id = t.getAttribute("aria-controls");
    const panel = id && document.getElementById(id);
    if (panel) {
      delete panel.dataset.active;
      panel.setAttribute("inert", "");
    }
  }

  trigger.setAttribute("aria-selected", "true");
  trigger.setAttribute("tabindex", "0");
  const active = document.getElementById(panelId);
  if (active) {
    active.dataset.active = "";
    active.removeAttribute("inert");
  }
  trigger.focus();
}

document.addEventListener("click", (e) => {
  const trigger = closestTarget(e, ".tab-trigger");
  if (trigger) activateTab(trigger);
});

document.addEventListener("keydown", (e) => {
  const trigger = closestTarget(e, ".tab-trigger");
  if (!trigger) return;

  const tablist = trigger.closest(".tab-list");
  if (!tablist) return;

  const tabs = [...tablist.querySelectorAll<HTMLElement>(".tab-trigger")];
  const idx = tabs.indexOf(trigger);

  let next: number;
  switch (e.key) {
    case "ArrowLeft": {
      next = (idx - 1 + tabs.length) % tabs.length;
      break;
    }
    case "ArrowRight": {
      next = (idx + 1) % tabs.length;
      break;
    }
    case "End": {
      next = tabs.length - 1;
      break;
    }
    case "Home": {
      next = 0;
      break;
    }
    default:
      return;
  }

  e.preventDefault();
  activateTab(tabs[next]);
});
