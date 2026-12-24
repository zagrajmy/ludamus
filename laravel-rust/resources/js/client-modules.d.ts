// NOTE: Django's client scripts, aliased in vite.config.ts and type-checked by Django's own
// `tsc`; only the entries this side calls are declared, so this check stays off that tree.
declare module "@client/parley/outbox-store" {
  export function forgetOutboxes(owner: string | null): void;
}

declare module "@client/parley/parley" {
  export function mountParley(element: HTMLElement, initialOpen: boolean): void;
}

declare module "@client/combobox" {
  export function wireComboboxes(): void;
}

declare module "@client/combobox-chips" {}

declare module "@client/menu" {
  export type MenuHandle = { close: () => void; destroy: () => void };
  export function initMenu(root: HTMLElement): MenuHandle | null;
}
