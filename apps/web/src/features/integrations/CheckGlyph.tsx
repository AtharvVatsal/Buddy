import { AlertTriangle, CheckCircle2, Circle, CircleAlert, CircleHelp, CircleMinus, Info, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import type { Check } from "./ladder";

const GLYPH: Record<Check, { icon: LucideIcon; tone: string }> = {
  ok: { icon: CheckCircle2, tone: "text-ok" },
  attention: { icon: AlertTriangle, tone: "text-signal" },
  unknown: { icon: CircleHelp, tone: "text-fg" },
  not_needed: { icon: CircleMinus, tone: "text-faint" },
  off: { icon: Circle, tone: "text-faint" },
  info: { icon: Info, tone: "text-faint" },
  lost: { icon: CircleAlert, tone: "text-signal" },
};

/** A check's state as a shape, so it never rests on colour; the words are always beside it. */
export function CheckGlyph({ check, className }: { check: Check; className?: string }) {
  const { icon: Icon, tone } = GLYPH[check];
  return <Icon aria-hidden data-check={check} className={cn("size-[18px] shrink-0", tone, className)} strokeWidth={1.9} />;
}
