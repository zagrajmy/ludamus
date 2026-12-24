import { eventTimeZone, programmeDate, programmeDayStartHour } from "./event-time";

const announce = () => {
  document.dispatchEvent(new CustomEvent("schedule:filtered"));
};

const eventToday = () => programmeDate(Date.now(), eventTimeZone(), programmeDayStartHour());

const isFolded = (holder: HTMLElement) => "folded" in holder.dataset;

const setFolded = (holder: HTMLElement, folded: boolean) => {
  if (folded) holder.dataset.folded = "";
  else delete holder.dataset.folded;
  holder.querySelector("[data-day-fold]")?.setAttribute("aria-expanded", String(!folded));
};

const laneHeading = (lanes: HTMLElement, day: string) =>
  lanes.querySelector<HTMLElement>(`[data-lane-day-heading="${CSS.escape(day)}"]`);

const toggleFrom = (toggle: HTMLElement) => {
  const lanes = toggle.closest<HTMLElement>(".room-lanes");
  const holder =
    toggle.closest<HTMLElement>("[data-schedule-day]") ??
    toggle.closest<HTMLElement>("[data-day-heading]") ??
    (lanes && toggle.dataset.foldDay !== undefined
      ? laneHeading(lanes, toggle.dataset.foldDay)
      : null);
  if (!holder) return;
  setFolded(holder, !isFolded(holder));
  announce();
};

document.addEventListener("click", (event) => {
  const toggle =
    event.target instanceof Element ? event.target.closest<HTMLElement>("[data-day-fold]") : null;
  if (toggle) toggleFrom(toggle);
});

document.addEventListener("schedule:jump", (event) => {
  const slot = event.target instanceof Element ? event.target : null;
  if (!slot) return;
  const section = slot.closest<HTMLElement>("[data-schedule-day][data-folded]");
  if (section) {
    setFolded(section, false);
    announce();
  }
  const line = slot.closest<HTMLElement>("[data-lane-day]");
  const lanes = line?.closest<HTMLElement>(".room-lanes");
  const heading =
    line?.dataset.laneDay !== undefined && lanes ? laneHeading(lanes, line.dataset.laneDay) : null;
  if (heading && isFolded(heading)) {
    setFolded(heading, false);
    announce();
  }
});

const foldPastDays = (holders: HTMLElement[], today: string) => {
  const fresh = holders.filter((holder) => !("foldBound" in holder.dataset));
  for (const holder of fresh) holder.dataset.foldBound = "";
  if (holders.length < 2 || !holders.some((holder) => (holder.dataset.day ?? "") >= today)) {
    return false;
  }
  const past = fresh.filter((holder) => (holder.dataset.day ?? "") < today);
  for (const holder of past) setFolded(holder, true);
  return past.length > 0;
};

const autoFold = () => {
  const today = eventToday();
  let folded = foldPastDays(
    [...document.querySelectorAll<HTMLElement>("[data-schedule-day][data-day]")],
    today,
  );
  for (const lanes of document.querySelectorAll<HTMLElement>(".room-lanes")) {
    folded =
      foldPastDays(
        [...lanes.querySelectorAll<HTMLElement>("[data-day-heading][data-day]")],
        today,
      ) || folded;
  }
  if (folded) announce();
};

autoFold();
document.body.addEventListener("htmx:afterSwap", autoFold);
