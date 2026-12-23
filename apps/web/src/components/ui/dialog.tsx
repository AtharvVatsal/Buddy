import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export const Dialog = DialogPrimitive.Root;

interface DialogContentProps {
  title: string;
  description?: string;
  children: ReactNode;
  /** A wider panel for forms with several fields. */
  wide?: boolean;
  /** Work is under way that closing wouldn't stop, so there is no close button until it ends. */
  busy?: boolean;
}

export function DialogContent({ title, description, children, wide = false, busy = false }: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim/60 data-[state=open]:animate-[fade-in_140ms_ease-out]" />
      <DialogPrimitive.Content
        className={cn(
          "fixed left-1/2 top-[8vh] z-[60] max-h-[84vh] w-[calc(100vw-2.5rem)] -translate-x-1/2 [@media(max-height:760px)]:top-[3vh] [@media(max-height:760px)]:max-h-[94vh] overflow-y-auto rounded-panel bg-panel px-6 py-[22px] shadow-pop data-[state=open]:animate-[dialog-in_200ms_var(--ease-out)]",
          wide ? "max-w-[35rem]" : "max-w-[30rem]",
        )}
      >
        <DialogPrimitive.Title className="pr-8 text-lead font-bold">{title}</DialogPrimitive.Title>
        {description ? (
          <DialogPrimitive.Description className="mt-1.5 text-ui leading-relaxed text-muted">{description}</DialogPrimitive.Description>
        ) : (
          <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
        )}
        <div className="mt-5">{children}</div>
        {busy ? null : (
          <DialogPrimitive.Close
            aria-label="Close"
            className="absolute right-3 top-3 grid size-8 place-items-center rounded-control text-faint transition-colors hover:bg-raised hover:text-fg"
          >
            <X className="size-4" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export const DialogClose = DialogPrimitive.Close;
