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
