const root = document.querySelector<HTMLElement>("[data-enroll-preview]");

type HintTone = "leave" | "seat" | "wait";

const HINT_TONES: Record<HintTone, string[]> = {
  leave: ["text-foreground-muted"],
  seat: ["text-success-text"],
  wait: ["text-warning-text"],
};

const paint = (hint: HTMLElement, kind: HintTone | null, text = "") => {
  for (const classes of Object.values(HINT_TONES)) hint.classList.remove(...classes);
  if (kind === null) {
    hint.hidden = true;
    return;
  }
  hint.textContent = text;
  hint.classList.add(...HINT_TONES[kind]);
  hint.hidden = false;
};

if (root) {
  const seatsLeft = Number(root.dataset.seatsLeft ?? 0);
  const rows = [...root.querySelectorAll<HTMLElement>("[data-enroll-row]")];
  const tally = root.querySelector<HTMLElement>("[data-enroll-tally]");
  const tallySeats = root.querySelector<HTMLElement>("[data-enroll-tally-seats]");
  const tallyWait = root.querySelector<HTMLElement>("[data-enroll-tally-wait]");
  const guests = root.querySelector<HTMLInputElement>('input[name="guests"]');
  const guestsBefore = Number(guests?.defaultValue || 0);
  const cta = root.querySelector<HTMLElement>("[data-enroll-cta]");

  const update = () => {
    let free = seatsLeft;
    let seated = 0;
    let waiting = 0;
    let viewerJoins: HintTone | null = null;
    for (const row of rows) {
      const box = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (box && !box.checked && row.dataset.occupiesSeat === "1") free += 1;
    }
    for (const row of rows) {
      const box = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const hint = row.querySelector<HTMLElement>("[data-seat-hint]");
      if (!box || !hint) continue;
      const currentIn = row.dataset.currentIn === "1";
      if (box.checked && !currentIn) {
        if (free > 0) {
          paint(hint, "seat", root.dataset.msgSeat ?? "");
          free -= 1;
          seated += 1;
          if (row === rows[0] && !box.disabled) viewerJoins = "seat";
        } else {
          paint(hint, "wait", root.dataset.msgWait ?? "");
          waiting += 1;
          if (row === rows[0] && !box.disabled) viewerJoins = "wait";
        }
      } else if (!box.checked && currentIn) {
        paint(hint, "leave", root.dataset.msgLeave ?? "");
      } else {
        paint(hint, null);
      }
    }
    if (guests) {
      const added = Number(guests.value || 0) - guestsBefore;
      if (added > 0) seated += added;
    }
    if (tally && tallySeats && tallyWait) {
      tallySeats.textContent = String(seated);
      tallyWait.textContent = String(waiting);
      tally.hidden = seated + waiting === 0;
    }
    if (cta) {
      if (viewerJoins === "seat") cta.textContent = cta.dataset.msgJoin ?? "";
      else if (viewerJoins === "wait") cta.textContent = cta.dataset.msgWaitJoin ?? "";
      else cta.textContent = cta.dataset.msgConfirm ?? "";
    }
  };

  root.addEventListener("change", update);
  update();
}
