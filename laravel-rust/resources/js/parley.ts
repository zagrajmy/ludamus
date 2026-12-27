let host: HTMLElement | undefined;
let clickedEarly = false;

/** A click on the server-rendered launcher before the shell hydrates opens the chat once it can. */
export function noteEarlyLauncherClicks(): void {
  document.addEventListener(
    "click",
    (event) => {
      if (
        host === undefined &&
        event.target instanceof Element &&
        event.target.closest("[data-parley-launcher]")
      ) {
        clickedEarly = true;
      }
    },
    { capture: true },
  );
}

/** Whether the chat already lives on this document; a shell drawn after it leaves its root out. */
export const parleyLive = (): boolean => host !== undefined;

/** Takes over the shell's server-rendered root and starts the chat the way `index.ts` does. */
export function adoptParley(rendered: HTMLElement): void {
  if (host !== undefined) return;
  const root = rendered.cloneNode(true) as HTMLElement;
  rendered.hidden = true;
  rendered.replaceChildren();
  document.body.append(root);
  host = root;

  let open = false;
  let loading: Promise<void> | undefined;
  const start = (wanted: boolean) => {
    open ||= wanted;
    loading ??= import("@client/parley/parley").then(({ mountParley }) => mountParley(root, open));
  };
  root
    .querySelector("[data-parley-launcher]")
    ?.addEventListener("click", () => start(true), { once: true });
  if (clickedEarly || globalThis.location.hash.startsWith("#parley:")) start(true);
  else if ("requestIdleCallback" in globalThis) {
    globalThis.requestIdleCallback(() => start(false), { timeout: 2000 });
  } else {
    setTimeout(() => start(false), 1000);
  }
}
