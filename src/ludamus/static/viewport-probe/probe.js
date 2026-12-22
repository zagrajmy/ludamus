// Reads every viewport number Safari exposes and prints them over the page;
// index.html says what each coloured edge means.
const readout = document.getElementById("readout");
const panel = document.getElementById("panel");
const scroller = document.getElementById("app-scroll");
const footer = document.getElementById("footer");
const fixedBottom = document.getElementById("fixed-bottom");
const rows = document.getElementById("rows");
const ruler = document.getElementById("ruler");

for (let i = 1; i <= 60; i += 1) {
  const p = document.createElement("p");
  p.textContent = `row ${i}`;
  rows.append(p);
}

for (let y = 0; y <= 1400; y += 50) {
  const tick = document.createElement("span");
  tick.style.top = `${y}px`;
  tick.textContent = String(y);
  ruler.append(tick);
}

const round = (n) => Math.round(n * 10) / 10;
const rect = (el) => el.getBoundingClientRect();

const probes = () =>
  [...document.querySelectorAll("[data-probe]")]
    .map((el) => `${el.dataset.probe.padEnd(22)} ${round(rect(el).height)}`)
    .join("\n");

const iosVersion = () => {
  const m = /OS (\d+)_(\d+)(?:_(\d+))?/.exec(navigator.userAgent);
  return m ? `${m[1]}.${m[2]}${m[3] ? `.${m[3]}` : ""}` : "not iOS?";
};

// Meta's in-app browsers sign the user agent with FBAN/FBAV; Instagram by name.
const inApp = () => /FBAN\/\w+|FBAV|Instagram/.exec(navigator.userAgent)?.[0] ?? "no";

const measure = () => {
  const vv = window.visualViewport;
  // The keyboard shrinks only the visual viewport; keep every reading above it.
  if (vv) panel.style.maxHeight = `${vv.height - rect(panel).top - 24}px`;
  const shell = rect(scroller);
  const viewportBottom = rect(fixedBottom).bottom;
  const footerBottom = rect(footer).bottom;
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  readout.textContent = [
    `iOS ${iosVersion()}  in-app=${inApp()}  standalone=${standalone}  dpr=${window.devicePixelRatio}`,
    `screen ${screen.width}x${screen.height}  inner ${window.innerWidth}x${window.innerHeight}  outer ${window.outerHeight}`,
    `visualViewport h=${vv ? round(vv.height) : "n/a"} top=${vv ? round(vv.offsetTop) : "n/a"} scale=${vv ? vv.scale : "n/a"}`,
    `html.clientHeight ${document.documentElement.clientHeight}  body.clientHeight ${document.body.clientHeight}`,
    probes(),
    `shell top=${round(shell.top)} bottom=${round(shell.bottom)} h=${round(shell.height)}`,
    `scroller bottom vs fixed bottom:0 (y=${round(viewportBottom)}) → ${round(shell.bottom - viewportBottom)}px (negative = cut short)`,
    `#app-scroll clientH=${scroller.clientHeight} scrollH=${scroller.scrollHeight} scrollTop=${round(scroller.scrollTop)}`,
    `toolbar cover (footer ::after) ${getComputedStyle(footer, "::after").height}`,
    `page end (footer bottom) at y=${round(footerBottom)}  vs innerHeight ${window.innerHeight}  → ${round(window.innerHeight - footerBottom)}px of room below it`,
    `document scrollY=${round(window.scrollY)}  html.scrollHeight=${document.documentElement.scrollHeight}`,
  ].join("\n");
};

const switches = document.querySelectorAll("[data-switch]");

const isOn = ({ dataset: { switch: name, value } }) => {
  const params = new URLSearchParams(location.search);
  return value === undefined ? params.has(name) : (params.get(name) ?? "") === value;
};

const markSwitches = () => {
  for (const button of switches) button.setAttribute("aria-pressed", String(isOn(button)));
};

for (const button of switches) {
  // Keeps focus in the text field, so the keyboard stays up across a switch.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    const { switch: name, value } = button.dataset;
    const params = new URLSearchParams(location.search);
    if (value === undefined ? isOn(button) : value === "") params.delete(name);
    else params.set(name, value ?? "1");
    // The address keeps naming the setup, so a reload or a shared link has it.
    history.replaceState(null, "", `${location.pathname}?${params}`);
    applySetup();
    markSwitches();
    measure();
    // Safari settles a changed viewport-fit after the current frame.
    setTimeout(measure, 500);
  });
}

markSwitches();
measure();
window.addEventListener("resize", measure);
window.addEventListener("scroll", measure, { passive: true });
scroller.addEventListener("scroll", measure, { passive: true });
window.visualViewport?.addEventListener("resize", measure);
window.visualViewport?.addEventListener("scroll", measure);
window.addEventListener("load", measure);
setTimeout(measure, 1000);
