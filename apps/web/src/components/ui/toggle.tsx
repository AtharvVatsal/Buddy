import { cn } from "@/lib/cn";

/** An on/off switch, named by the element its id points at. */
export function Toggle({ on, labelledBy, describedBy, disabled, onChange }: { on: boolean; labelledBy: string; describedBy: string; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "relative mt-0.5 h-[22px] w-[38px] shrink-0 rounded-full border transition-colors duration-[140ms] disabled:opacity-60",
        on ? "border-accent bg-accent" : "border-edge bg-line-strong hover:border-faint",
      )}
    >
      <span
        className={cn(
          "absolute top-[2px] size-4 rounded-full transition-[left,background-color] duration-[140ms] ease-(--ease-out)",
          on ? "left-[18px] bg-accent-ink" : "left-[2px] bg-fg",
        )}
      />
    </button>
  );
}
