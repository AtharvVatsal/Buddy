import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export const buttonStyles = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control font-semibold transition-[background-color,border-color,color] duration-[140ms] ease-(--ease-out) active:translate-y-px disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        /** The one main action of a view. */
        primary: "bg-primary text-primary-ink hover:bg-primary-strong",
        /** Only for the action that resolves something that needs you. */
        signal: "bg-signal text-signal-ink hover:bg-signal-strong",
        secondary: "bg-raised text-fg hover:bg-hover",
        ghost: "text-muted hover:bg-raised hover:text-fg",
        danger: "text-danger hover:bg-danger-soft",
      },
      size: {
        sm: "h-7 px-2.5 text-meta",
        md: "h-8 px-3.5 text-ui",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonStyles>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonStyles({ variant, size }), className)} {...props} />;
}
