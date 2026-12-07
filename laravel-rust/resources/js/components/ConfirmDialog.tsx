import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";

import { Icon } from "./Icon";
import { exclamationTriangleOutline } from "./icons";

/** Django's `confirm.ts` dialog: a danger question with Cancel and Confirm. */
export function ConfirmDialog({
  open,
  message,
  labels,
  onClose,
  onConfirm,
}: {
  open: boolean;
  message: string;
  labels: { title: string; cancel: string; confirm: string };
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AlertDialogBackdrop className="fixed inset-0 z-40 bg-black/50" />
      <AlertDialogContent className="fixed left-1/2 top-1/3 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-border bg-bg-secondary p-0 shadow-(--shadow-elevated)">
        <div className="flex items-start gap-3 px-6 py-4">
          <span className="mt-0.5 flex-shrink-0 text-danger">
            <Icon icon={exclamationTriangleOutline} className="w-6 h-6" />
          </span>
          <div>
            <AlertDialogTitle className="font-semibold text-foreground text-base">
              {labels.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="mt-1 text-sm text-foreground-secondary text-pretty">
              {message}
            </AlertDialogDescription>
          </div>
        </div>
        <div className="flex justify-end gap-2 px-6 pb-4">
          <AlertDialogClose className="btn btn-secondary">{labels.cancel}</AlertDialogClose>
          <AlertDialogClose className="btn btn-danger" onClick={onConfirm}>
            {labels.confirm}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
