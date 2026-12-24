interface NavigateEvent {
  canIntercept: boolean;
  destination: { url: string };
  formData?: FormData | null;
  hashChange: boolean;
  intercept: (options?: {
    focusReset?: "after-transition" | "manual";
    handler?: () => Promise<void> | void;
    scroll?: "after-transition" | "manual";
  }) => void;
  navigationType: "push" | "reload" | "replace" | "traverse";
  sourceElement?: Element | null;
}

interface Navigation {
  addEventListener(type: "navigate", handler: (e: NavigateEvent) => void): void;
  currentEntry?: { key?: string } | null;
}

declare var navigation: Navigation | undefined;
