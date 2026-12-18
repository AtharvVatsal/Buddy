import { TriangleAlert, X } from "lucide-react";
import type { ArchitectureDiagram, ArchitectureTrace, TraceStep } from "@buddy/shared";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";

/** Whether the code shows a step, in words: Buddy's check, not the model's. */
function originWords(s: TraceStep, label: (id: string) => string): string {
  if (s.origin === "inside") return `Inside ${label(s.from)}`;
  if (s.origin === "detected") return `Found in the code: ${plural(s.imports, "import")}`;
  return s.reverse ? "Inferred: the code shows the reverse" : "Inferred, not in the code";
}

/** The chosen flow in the panel beside the diagram: its steps in order, each with what the code shows. */
export function TraceSteps({ trace: t, diagram, onOpenFile, onSelect, onClose }: { trace: ArchitectureTrace; diagram: ArchitectureDiagram; onOpenFile: (path: string) => void; onSelect: (id: string) => void; onClose: () => void }) {
  const labels = new Map(diagram.nodes.map((n) => [n.id, n.label]));
  const label = (id: string) => labels.get(id) ?? id;
  const fileButton = (path: string) => (
    <button type="button" onClick={() => onOpenFile(path)} className="text-left font-mono text-[12px] text-fg underline decoration-faint hover:decoration-fg underline-offset-2 [overflow-wrap:anywhere]">
      {path}
    </button>
  );
  const end = (id: string) => (
    <button type="button" onClick={() => onSelect(id)} className="font-medium text-fg underline-offset-2 hover:underline">
      {label(id)}
    </button>
  );
  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-fg">{t.question}</h3>
          <p className="text-[12px] text-faint">
            Traced {timeAgo(t.createdAt)} with {t.model}
          </p>
        </div>
        <button type="button" aria-label="Close the flow" onClick={onClose} className="grid size-7 shrink-0 place-items-center rounded-control text-faint hover:bg-raised hover:text-fg">
          <X className="size-4" />
        </button>
      </div>

      {t.stale ? (
        <p className="flex items-start gap-2 rounded-control border border-signal/30 bg-signal-soft px-3 py-2 text-[12px] text-signal">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>{t.stale}</span>
        </p>
      ) : null}

      {t.steps.length === 0 ? (
        <p className="text-faint">The model named no steps between this diagram's components.</p>
      ) : (
        <>
          <p className="text-[12px] text-faint">What happens at each step is in the model's words; whether the code shows it is Buddy's check.</p>
          <ol aria-label="Steps" className="space-y-3">
            {t.steps.map((s, i) => (
              <li key={i} className={cn("border-l-2 pl-3", s.origin === "detected" ? "border-ok/70" : s.origin === "inside" ? "border-line-strong" : "border-dashed border-line-strong")}>
                <div className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="font-mono text-[12px] text-faint">{i + 1}.</span>
                  {end(s.from)}
                  {s.from !== s.to ? (
                    <>
                      <span className="text-faint">{" → "}</span>
                      {end(s.to)}
                    </>
                  ) : null}
                </div>
                <p className="text-muted">{s.what}</p>
                <p data-origin className={cn("text-[12px]", s.origin === "detected" ? "text-ok" : s.reverse ? "text-signal" : "text-faint")}>
                  {originWords(s, label)}
                </p>
                {s.evidence.length > 0 ? (
                  <ul className="mt-1.5 space-y-1.5 text-[12px] text-faint">
                    {s.evidence.map((x) => (
                      <li key={`${x.from}>${x.to}`}>
                        <div>{fileButton(x.from)}</div>
                        <div className="pl-3">imports {x.package ? <span className="font-mono text-muted">{x.to}</span> : fileButton(x.to)}</div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        </>
      )}

      {t.dropped.length > 0 ? (
        <div>
          <h4 id={`dropped-${t.id}`} className="font-semibold text-fg">
            Left out
          </h4>
          <ul aria-labelledby={`dropped-${t.id}`} className="mt-1 list-disc space-y-0.5 pl-4 text-muted marker:text-faint">
            {t.dropped.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {t.cannotTell ? <p className="text-muted">What the diagram can't show: {t.cannotTell}</p> : null}
      <p className="text-[12px] text-faint">
        Sent to a model {t.context.local ? "on this computer" : "in the cloud"}: the question and {plural(t.context.components, "component")}
        {t.context.withheld > 0 ? `; ${plural(t.context.withheld, "component")} held back by the data controls` : ""}.
      </p>
    </section>
  );
}
