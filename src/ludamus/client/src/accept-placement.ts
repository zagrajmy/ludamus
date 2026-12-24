const addMinutes = (wallClock: string, minutes: number) => {
  const at = new Date(`${wallClock}:00Z`);
  at.setUTCMinutes(at.getUTCMinutes() + minutes);
  return at.toISOString().slice(0, 16);
};

for (const form of document.querySelectorAll<HTMLFormElement>("form[data-busy-spaces]")) {
  const space = form.elements.namedItem("space");
  const start = form.elements.namedItem("start_time");
  const data = document.getElementById(form.dataset.busySpaces ?? "");
  if (!(space instanceof HTMLSelectElement) || !(start instanceof HTMLInputElement) || !data) {
    continue;
  }
  const busyBySpace: Record<string, [string, string][]> = JSON.parse(data.textContent ?? "{}");
  const minutes = Number(form.dataset.durationMinutes ?? "0");
  const takenLabel = form.dataset.takenLabel ?? "";

  const apply = () => {
    const from = start.value.slice(0, 16);
    const to = from ? addMinutes(from, minutes) : "";
    for (const option of space.options) {
      if (!option.value) continue;
      const isTaken =
        from !== "" &&
        (busyBySpace[option.value] ?? []).some(
          ([busyFrom, busyTo]) => busyFrom < to && busyTo > from,
        );
      const label = option.dataset.label ?? "";
      option.textContent = isTaken ? `${label} · ${takenLabel}` : label;
    }
  };

  start.addEventListener("input", apply);
  apply();
}
