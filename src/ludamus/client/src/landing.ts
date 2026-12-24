import { inputById } from "./dom";

const org = inputById("aud-org");
const gracz = inputById("aud-gracz");

const landing = document.querySelector(".landing");
if (landing) {
  setTimeout(() => landing.classList.add("ld-done"), 1600);
}

if (org && gracz) {
  if (location.hash === "#gracze" || location.hash === "#g-conventions-heading")
    gracz.checked = true;

  const sync = () => {
    history.replaceState(null, "", gracz.checked ? "#gracze" : location.pathname + location.search);
  };
  org.addEventListener("change", sync);
  gracz.addEventListener("change", sync);
  addEventListener("hashchange", () => {
    if (location.hash === "#gracze" || location.hash === "#g-conventions-heading")
      gracz.checked = true;
    else if (location.hash === "" || location.hash === "#") org.checked = true;
  });
}

const steps = [...document.querySelectorAll<HTMLInputElement>('input[name="landing-krok"]')];
const scena = document.querySelector(".sc");

document.getElementById("scena")?.addEventListener("keydown", (event) => {
  const { key } = event;
  const step = steps[Number(key) - 1];
  if (!step || !/^[1-9]$/.test(key)) return;
  event.preventDefault();
  step.checked = true;
  step.dispatchEvent(new Event("change", { bubbles: true }));
});
if (scena && steps.length > 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  let timer = 0;
  const advance = () => {
    if (document.hidden) return;
    const current = steps.findIndex((step) => step.checked);
    steps[(current + 1) % steps.length].checked = true;
  };
  const observer = new IntersectionObserver(
    ([entry]) => {
      clearInterval(timer);
      if (entry.isIntersecting) timer = globalThis.setInterval(advance, 6000);
    },
    { threshold: 0.3 },
  );
  observer.observe(scena);
  const handOver = () => {
    clearInterval(timer);
    observer.disconnect();
  };
  for (const step of steps) step.addEventListener("change", handOver);
}
