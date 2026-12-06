import type { ReactNode, Ref } from "react";

import { Icon, type IconName } from "./icons";

export const ICON_BUTTON =
  "grid size-10 shrink-0 place-items-center rounded-xl text-foreground-muted float:size-8 float:rounded-[10px] hover:bg-bg-tertiary hover:text-foreground focus-visible:outline-2 focus-visible:outline-border-focus";

export function IconButton({
  buttonRef,
  icon,
  label,
  onClick,
}: {
  buttonRef?: Ref<HTMLButtonElement>;
  icon: IconName;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      className={ICON_BUTTON}
      onClick={onClick}
      ref={buttonRef}
      type="button"
    >
      <Icon className="size-5" name={icon} />
    </button>
  );
}

// The top of every view, which drags the window where it floats and pulls
// the phone's full-screen list down to close it. One height
// for all of them keeps close in one spot as the views change.
export function TitleBar({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={`box-content flex h-10 touch-none items-center gap-1 border-b border-border p-[7px] pt-[max(7px,env(safe-area-inset-top))] float:cursor-grab float:pt-[7px] float:select-none ${className}`}
      data-parley-drag
    >
      {children}
    </header>
  );
}

// A panel's own title bar: back to where it came from, its name, whatever
// it adds, and close.
export function PanelHeader({
  back,
  backRef,
  children,
  close,
  closeLabel,
  title,
}: {
  back: { label: string; run: () => void } | null;
  backRef?: Ref<HTMLButtonElement>;
  children?: ReactNode;
  close: () => void;
  closeLabel: string;
  title: string;
}) {
  return (
    <TitleBar>
      {back !== null && (
        <IconButton buttonRef={backRef} icon="Back" label={back.label} onClick={back.run} />
      )}
      <h2 className={`min-w-0 flex-1 truncate text-lg font-bold ${back === null ? "pl-1.5" : ""}`}>
        {title}
      </h2>
      {children}
      <IconButton icon="Close" label={closeLabel} onClick={close} />
    </TitleBar>
  );
}
