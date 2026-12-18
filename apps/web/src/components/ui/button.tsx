import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export const buttonStyles = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-medium transition-[background-color,border-color,color] duration-[120ms] ease-(--ease-out) active:translate-y-px disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        /** The page's ordinary main action. */
        primary: "bg-primary font-semibold text-accent-ink hover:bg-primary-strong",
        /** Only for the action that resolves something that needs you. */
        signal: "bg-signal font-semibold text-signal-ink hover:bg-signal-strong",
        secondary: "border border-line-strong bg-raised text-fg hover:border-edge hover:bg-hover",
        ghost: "text-muted hover:bg-raised hover:text-fg",
        danger: "border border-danger/35 bg-danger-soft text-danger hover:border-danger/60 hover:bg-danger/20",
      },
      size: {
        sm: "h-8 px-3 text-[13.5px]",
        md: "h-9 px-4 text-ui",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonStyles>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonStyles({ variant, size }), className)} {...props} />;
}
