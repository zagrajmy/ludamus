const root = document.querySelector<HTMLElement>("[data-parley-root]")!;

let open = false;
let loading: Promise<void> | undefined;
const start = (wanted: boolean) => {
  open ||= wanted;
  loading ??= import("./parley").then(({ mountParley }) => mountParley(root, open));
};
root
  .querySelector("[data-parley-launcher]")!
  .addEventListener("click", () => start(true), { once: true });
if (globalThis.location.hash.startsWith("#parley:")) start(true);
else if ("requestIdleCallback" in globalThis) {
  globalThis.requestIdleCallback(() => start(false), { timeout: 2000 });
} else {
  setTimeout(() => start(false), 1000);
}
