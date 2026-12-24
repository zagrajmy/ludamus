const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

const startCountdown = () => {
  const el = document.getElementById("encounter-countdown");
  if (!el) return;
  const startTime = new Date(el.dataset.startTime ?? "").getTime();
  const startedText = el.dataset.startedText ?? "";
  const parts = ["days", "hours", "minutes", "seconds"].map((unit) =>
    document.getElementById(`cd-${unit}`),
  );

  const update = () => {
    const diff = startTime - Date.now();
    if (diff <= 0) {
      el.className = "text-center text-sm text-foreground-secondary";
      el.textContent = startedText;
      return;
    }
    const values = [
      Math.floor(diff / 86_400_000),
      Math.floor((diff % 86_400_000) / 3_600_000),
      Math.floor((diff % 3_600_000) / 60_000),
      Math.floor((diff % 60_000) / 1000),
    ];
    for (const [index, part] of parts.entries()) {
      if (part) part.textContent = pad(values[index]);
    }
    requestAnimationFrame(update);
  };
  update();
};

const wireQrDialog = () => {
  for (const button of document.querySelectorAll<HTMLElement>("[data-show-qr]")) {
    button.addEventListener("click", () => {
      const dialog = document.getElementById(button.dataset.showQr ?? "");
      if (dialog instanceof HTMLDialogElement) dialog.showModal();
    });
  }
  for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[data-qr-dialog]")) {
    dialog.addEventListener("click", (event: MouseEvent) => {
      if (event.target === dialog) dialog.close();
    });
  }
};

const SAVE_COLLAPSE_DELAY_MS = 300;

const setSaved = (card: HTMLElement, saved: boolean) => {
  card.querySelector("[data-rsvp-save-prompt]")?.classList.toggle("hidden", saved);
  card.querySelector("[data-rsvp-save-done]")?.classList.toggle("hidden", !saved);
};

const wireSavePrompt = (card: HTMLElement) => {
  for (const button of card.querySelectorAll<HTMLElement>("[data-rsvp-restore-prompt]")) {
    button.addEventListener("click", () => setSaved(card, false));
  }
  for (const popover of card.querySelectorAll<HTMLElement>(
    "[data-rsvp-save-prompt] [data-copy] [data-copy-popover]",
  )) {
    new MutationObserver(() => {
      if (popover.dataset.show === undefined) setSaved(card, true);
    }).observe(popover, { attributeFilter: ["data-show"], attributes: true });
  }
  for (const link of card.querySelectorAll<HTMLAnchorElement>("[data-rsvp-save-prompt] a[href]")) {
    link.addEventListener("click", () => {
      globalThis.setTimeout(() => setSaved(card, true), SAVE_COLLAPSE_DELAY_MS);
    });
  }
};

startCountdown();
wireQrDialog();
for (const card of document.querySelectorAll<HTMLElement>("[data-rsvp-save]")) {
  wireSavePrompt(card);
}
