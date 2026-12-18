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
        "relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors duration-[160ms] disabled:opacity-60",
        on ? "border-accent bg-accent" : "border-edge bg-raised hover:border-faint",
      )}
    >
      <span
        className={cn(
          "absolute top-[2px] size-[18px] rounded-full transition-[left,background-color] duration-[160ms] ease-(--ease-out)",
          on ? "left-[21px] bg-accent-ink" : "left-[2px] bg-muted",
        )}
      />
    </button>
  );
}
