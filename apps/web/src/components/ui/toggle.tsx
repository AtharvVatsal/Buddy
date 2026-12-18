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
      className={cn("relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-60", on ? "border-accent bg-accent" : "border-line-strong bg-raised")}
    >
      <span className={cn("absolute top-0.5 size-[18px] rounded-full transition-all", on ? "bg-canvas" : "bg-fg", on ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}
