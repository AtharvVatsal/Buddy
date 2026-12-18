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
}

export function DialogContent({ title, description, children, wide = false }: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-bar/75 backdrop-blur-[3px] data-[state=open]:animate-[fade-in_160ms_ease-out]" />
      <DialogPrimitive.Content
        className={cn(
          "fixed left-1/2 top-[8vh] z-[60] max-h-[84vh] w-[calc(100vw-2rem)] -translate-x-1/2 overflow-y-auto rounded-panel border border-line-strong bg-surface p-6 shadow-pop data-[state=open]:animate-[dialog-in_200ms_var(--ease-out)]",
          wide ? "max-w-[38rem]" : "max-w-[30rem]",
        )}
      >
        <DialogPrimitive.Title className="pr-8 text-section font-semibold leading-snug tracking-[-0.01em]">{title}</DialogPrimitive.Title>
        {description ? (
          <DialogPrimitive.Description className="mt-1.5 text-ui leading-relaxed text-muted">{description}</DialogPrimitive.Description>
        ) : (
          <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
        )}
        <div className="mt-5">{children}</div>
        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute right-3 top-3 grid size-8 place-items-center rounded-control text-faint transition-colors hover:bg-raised hover:text-fg"
        >
          <X className="size-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export const DialogClose = DialogPrimitive.Close;
