import { useMemo } from "react";
import type { CodeModule } from "@buddy/shared";
import { cn } from "@/lib/cn";
import { edgePath, layoutModules } from "./layout";

interface Props {
  modules: CodeModule[];
  selected: string | null;
  onSelect: (name: string | null) => void;
}

const clip = (s: string, n = 22) => (s.length > n ? `…${s.slice(s.length - n + 1)}` : s);

/**
 * The project's modules and which import from which (detected imports only). Arrows point from a module to
 * the module it depends on, so the foundations end up at the bottom. Every module is also reachable by
 * keyboard; the panel next to it says the same things in words.
 */
export function ModuleGraph({ modules, selected, onSelect }: Props) {
  const layout = useMemo(() => layoutModules(modules), [modules]);
  const byName = useMemo(() => new Map(layout.nodes.map((n) => [n.name, n])), [layout]);
  const info = useMemo(() => new Map(modules.map((m) => [m.name, m])), [modules]);

  return (
    <div className="overflow-auto rounded-panel border border-line bg-surface/60">
      <svg role="group" aria-label="Module dependency graph" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} className="block min-w-full">
        <defs>
          {(["idle", "active"] as const).map((k) => (
            <marker key={k} id={`arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={k === "active" ? "var(--color-accent-strong)" : "var(--color-faint)"} />
            </marker>
          ))}
        </defs>

        <g aria-hidden>
          {layout.edges.map((e) => {
            const from = byName.get(e.from);
            const to = byName.get(e.to);
            if (!from || !to) return null;
            const touches = selected !== null && (e.from === selected || e.to === selected);
            const dim = selected !== null && !touches;
            return (
              <path
                key={`${e.from}>${e.to}`}
                d={edgePath(from, to)}
                fill="none"
                stroke={touches ? "var(--color-accent-strong)" : "var(--color-faint)"}
                strokeWidth={Math.min(3, 1 + Math.log2(e.imports) / 2)}
                strokeDasharray={e.backward ? "4 3" : undefined}
                opacity={dim ? 0.15 : touches ? 0.95 : 0.55}
                markerEnd={`url(#arrow-${touches ? "active" : "idle"})`}
              />
            );
          })}
        </g>

        {layout.nodes.map((n) => {
          const m = info.get(n.name)!;
          const isSelected = selected === n.name;
          return (
            <g
              key={n.name}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              aria-label={`${n.name}: ${m.codeFiles} source files, depends on ${m.dependsOn.length} modules, used by ${m.usedBy.length}`}
              onClick={() => onSelect(isSelected ? null : n.name)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  onSelect(isSelected ? null : n.name);
                }
              }}
              className={cn("cursor-pointer outline-none [&:focus-visible>rect]:stroke-[var(--color-accent-strong)] [&:focus-visible>rect]:stroke-2")}
            >
              <rect x={n.x} y={n.y} width={n.width} height={n.height} rx={8} fill={isSelected ? "var(--color-accent-soft)" : "var(--color-raised)"} stroke={isSelected ? "var(--color-accent)" : "var(--color-line-strong)"} strokeWidth={isSelected ? 1.6 : 1} />
              <text x={n.x + 12} y={n.y + 19} fontSize={13} fontWeight={600} fill="var(--color-fg)">
                {clip(n.name)}
              </text>
              <text x={n.x + 12} y={n.y + 36} fontSize={11.5} fill="var(--color-muted)">
                {m.codeFiles} {m.codeFiles === 1 ? "file" : "files"}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
