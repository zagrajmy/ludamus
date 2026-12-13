// NOTE: Django's chat client, aliased in vite.config.ts and type-checked by Django's own
// `tsc`; only the entry the shell calls is declared, so this check stays off that tree.
declare module "@client/parley/parley" {
  export function mountParley(element: HTMLElement, initialOpen: boolean): void;
}
