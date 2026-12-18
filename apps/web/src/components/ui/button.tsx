import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const button = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-medium transition-colors disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-primary text-canvas hover:bg-primary-strong",
        /** Only for the action that resolves something that needs you. */
        signal: "bg-signal font-semibold text-signal-ink hover:bg-accent-strong",
        secondary: "border border-line-strong bg-raised text-fg hover:border-faint hover:bg-line",
        ghost: "text-muted hover:bg-raised hover:text-fg",
        danger: "border border-danger/40 bg-danger-soft text-danger hover:bg-danger/25",
      },
      size: {
        sm: "h-8 px-3 text-[13.5px]",
        md: "h-9 px-4 text-[15px]",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(button({ variant, size }), className)} {...props} />;
}
