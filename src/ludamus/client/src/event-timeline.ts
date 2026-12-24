import { play } from "cuelume";

const hourHasVisibleSection = (hour: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      `.time-slot-section[data-slot-hour="${CSS.escape(hour)}"]`,
    ),
  ].some((section) => !section.hidden);

let railListeners = new AbortController();
let railObserver: IntersectionObserver | undefined;

const initScheduleRail = (rail: HTMLElement) => {
  railListeners.abort();
  railListeners = new AbortController();
  railObserver?.disconnect();
  const { signal } = railListeners;

  const scrollRoot = document.getElementById("app-scroll");

  const hourLinks = [...rail.querySelectorAll<HTMLAnchorElement>("[data-schedule-rail-hour]")];
  if (hourLinks.length === 0) return;

  let active: HTMLAnchorElement | null = null;
  const setActive = (link: HTMLAnchorElement | null) => {
    if (link === active) return;
    if (active) delete active.dataset.active;
    active = link;
    if (active) active.dataset.active = "";
  };

  let visibleLinks = hourLinks;
  const linkByHour = new Map<string, HTMLAnchorElement>();

  const showEveryNth = (step: number, candidates: ReadonlySet<HTMLElement>) => {
    let indexInDay = -1;
    let dayLabel: HTMLElement | null = null;
    let dayHasHours = false;
    const closeDay = () => {
      if (dayLabel) dayLabel.hidden = !dayHasHours;
    };
    for (const child of rail.children) {
      if (!(child instanceof HTMLElement)) continue;
      if (Object.hasOwn(child.dataset, "scheduleRailHour")) {
        if (!candidates.has(child)) {
          child.hidden = true;
          continue;
        }
        indexInDay += 1;
        const shown = indexInDay % step === 0;
        child.hidden = !shown;
        if (shown) dayHasHours = true;
      } else {
        closeDay();
        dayLabel = child;
        dayHasHours = false;
        indexInDay = -1;
      }
    }
    closeDay();
  };

  const fitRail = () => {
    const candidates = new Set<HTMLElement>(
      hourLinks.filter((link) => {
        const hour = link.dataset.railHour;
        return hour !== undefined && hourHasVisibleSection(hour);
      }),
    );
    let step = 1;
    showEveryNth(step, candidates);
    const overflow = rail.scrollHeight - rail.clientHeight;
    const markerHeight =
      hourLinks.find((link) => !link.hidden)?.getBoundingClientRect().height ?? 0;
    if (overflow > 0 && markerHeight > 0) {
      const perDay: number[] = [];
      for (const child of rail.children) {
        if (!(child instanceof HTMLElement)) continue;
        if (!Object.hasOwn(child.dataset, "scheduleRailHour")) perDay.push(0);
        else if (candidates.has(child)) perDay[perDay.length - 1] += 1;
      }
      const hiddenAt = (k: number) => {
        let hidden = 0;
        for (const count of perDay) hidden += count - Math.ceil(count / k);
        return hidden;
      };
      const mustHide = Math.ceil(overflow / markerHeight);
      while (hiddenAt(step) < mustHide && step < hourLinks.length) step += 1;
      showEveryNth(step, candidates);
    }
    while (rail.scrollHeight > rail.clientHeight && step < hourLinks.length) {
      step += 1;
      showEveryNth(step, candidates);
    }
    const visible = new Set(hourLinks.filter((link) => !link.hidden));
    visibleLinks = [...visible];
    linkByHour.clear();
    let nearest: HTMLAnchorElement | undefined = visibleLinks[0];
    for (const link of hourLinks) {
      if (visible.has(link)) nearest = link;
      const hour = link.dataset.railHour;
      if (hour && nearest) linkByHour.set(hour, nearest);
    }
    if (active && !visible.has(active)) {
      const hour = active.dataset.railHour;
      setActive((hour ? linkByHour.get(hour) : undefined) ?? null);
    }
  };
  fitRail();
  globalThis.addEventListener("resize", fitRail, { signal });
  document.addEventListener("schedule:filtered", fitRail, { signal });

  const scrollToLink = (link: HTMLAnchorElement) => {
    const id = link.getAttribute("href")?.slice(1);
    const target = id ? document.getElementById(id) : null;
    target?.dispatchEvent(new Event("schedule:jump", { bubbles: true }));
    target?.scrollIntoView({ behavior: "auto", block: "start" });
    setActive(link);
  };

  for (const link of hourLinks) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      scrollToLink(link);
    });
  }

  const sections = [
    ...document.querySelectorAll<HTMLElement>(".time-slot-section[data-slot-hour]"),
  ];
  const visible = new Set<HTMLElement>();
  railObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!(entry.target instanceof HTMLElement)) continue;
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      let topmost: HTMLElement | null = null;
      let topY = Number.POSITIVE_INFINITY;
      for (const section of visible) {
        const { top } = section.getBoundingClientRect();
        if (top < topY) {
          topY = top;
          topmost = section;
        }
      }
      const hour = topmost?.dataset.slotHour;
      const link = hour ? linkByHour.get(hour) : undefined;
      if (link) setActive(link);
    },
    { root: scrollRoot, rootMargin: "-12% 0px -70% 0px", threshold: 0 },
  );
  for (const section of sections) railObserver.observe(section);

  let dragging = false;
  const linkAtY = (clientY: number) => {
    let nearest: HTMLAnchorElement | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const link of visibleLinks) {
      const rect = link.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      const distance = Math.abs(center - clientY);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = link;
      }
    }
    return nearest;
  };

  const scrubTo = (clientY: number) => {
    const link = linkAtY(clientY);
    if (link && link !== active) {
      play("tick");
      scrollToLink(link);
    }
  };

  let swallowClick = false;
  let scrubPointerId: number | null = null;

  rail.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (dragging) return;
    dragging = true;
    swallowClick = true;
    scrubPointerId = event.pointerId;
    scrubTo(event.clientY);
  });
  globalThis.addEventListener(
    "pointermove",
    (event) => {
      if (!dragging || event.pointerId !== scrubPointerId) return;
      rail.classList.add("is-scrubbing");
      scrubTo(event.clientY);
    },
    { signal },
  );
  const endDrag = (event: PointerEvent) => {
    if (!dragging || event.pointerId !== scrubPointerId) return;
    dragging = false;
    scrubPointerId = null;
    rail.classList.remove("is-scrubbing");
    setTimeout(() => {
      swallowClick = false;
    }, 0);
  };
  globalThis.addEventListener("pointerup", endDrag, { signal });
  globalThis.addEventListener("pointercancel", endDrag, { signal });

  rail.addEventListener("contextmenu", (event) => event.preventDefault());

  rail.addEventListener(
    "click",
    (event) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
};

const bootScheduleRail = () => {
  const rail = document.querySelector<HTMLElement>(".schedule-rail");
  if (!rail) {
    railListeners.abort();
    railObserver?.disconnect();
    return;
  }
  if ("railBound" in rail.dataset) return;
  rail.dataset.railBound = "";
  initScheduleRail(rail);
};

bootScheduleRail();
document.body.addEventListener("htmx:afterSwap", bootScheduleRail);
