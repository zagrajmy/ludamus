const { navigation } = globalThis;
const entryId =
  navigation?.currentEntry?.key ?? `${globalThis.location.pathname}${globalThis.location.search}`;

const root = document.getElementById("app-scroll");

if (root) {
  const key = `app-scroll:${entryId}`;

  const [navEntry] = performance.getEntriesByType("navigation");
  if (navEntry instanceof PerformanceNavigationTiming && navEntry.type === "back_forward") {
    const saved = sessionStorage.getItem(key);
    if (saved !== null) {
      const top = Number(saved);
      if (Number.isFinite(top)) root.scrollTop = top;
    }
  }

  new ResizeObserver(() => {
    root.style.setProperty("--app-scroll-w", `${root.clientWidth}px`);
  }).observe(root);

  let scheduled = 0;
  root.addEventListener(
    "scroll",
    () => {
      if (scheduled) return;
      scheduled = requestAnimationFrame(() => {
        scheduled = 0;
        sessionStorage.setItem(key, String(root.scrollTop));
      });
    },
    { passive: true },
  );
}
