import { ArrowRight, CheckCircle2, ChevronRight, FileCode2, Sparkles } from "lucide-react";
import type { ArchitectureDiagram, ArchitectureEdge, ArchitectureNode, DataCategory } from "@buddy/shared";
import { CATEGORY_LABELS } from "@/features/history/HistorySettings";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { KIND_WORDS, whereText } from "./ArchitectureCanvas";
import { Profile } from "./Profile";

interface Props {
  projectId: string;
  diagram: ArchitectureDiagram;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onOpenFile: (path: string) => void;
  /** Opens the inside of a component that has one. */
  onOpen?: (node: ArchitectureNode) => void;
  /** Shows a component's code: a file in the inspector, a folder in Files and structure. */
  onOpenCode?: (node: ArchitectureNode) => void;
  /** Shown instead of what the diagram is about while nothing is selected: a traced flow. */
  instead?: React.ReactNode;
  /** The arrow being inspected, as "from>to", and how to choose one. */
  selectedEdge?: string | null;
  onSelectEdge?: (key: string | null) => void;
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const listed = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Whether the code shows an arrow, in words, with how many imports (or files, for an outside system). */
export function originText(e: ArchitectureEdge): string {
  if (e.origin === "inferred") return "Inferred, not in the code";
  const viaPackage = e.evidence.length > 0 && e.evidence.every((x) => x.package);
  return `Found in the code: ${plural(e.imports, viaPackage ? "file" : "import")}${e.addedByBuddy ? ", added by Buddy" : ""}`;
}

/** The panel beside the diagram: what it is and how it was made, or the selected component and its arrows. */
export function Details({ projectId, diagram, selected, onSelect, onOpenFile, onOpen, onOpenCode, instead, selectedEdge = null, onSelectEdge }: Props) {
  const node = selected ? diagram.nodes.find((n) => n.id === selected) : undefined;
  const edge = !node && selectedEdge ? diagram.edges.find((e) => `${e.from}>${e.to}` === selectedEdge) : undefined;
  return (
    <aside
      aria-label="Diagram details"
      className="min-w-0 divide-y divide-line text-ui leading-relaxed [overflow-wrap:anywhere] [&>*:first-child]:pt-0 [&>*:last-child]:pb-0 [&>*]:py-4"
    >
      {node ? (
        <Component projectId={projectId} diagram={diagram} id={node.id} onSelect={onSelect} onOpenFile={onOpenFile} onOpen={onOpen} onOpenCode={onOpenCode} onSelectEdge={onSelectEdge} />
      ) : edge ? (
        <Arrow diagram={diagram} edge={edge} onSelect={onSelect} onOpenFile={onOpenFile} />
      ) : (
        (instead ?? <About diagram={diagram} />)
      )}
    </aside>
  );
}

/** A project file named in the evidence, opened in the inspector. */
function FileButton({ path, onOpenFile }: { path: string; onOpenFile: (path: string) => void }) {
  return (
    <button type="button" onClick={() => onOpenFile(path)} className="text-left font-mono text-micro text-fg underline decoration-line-strong underline-offset-2 transition-colors hover:text-accent hover:decoration-accent [overflow-wrap:anywhere]">
      {path}
    </button>
  );
}

/** The imports behind an arrow, each opening its file. */
function Evidence({ edge: e, onOpenFile }: { edge: ArchitectureEdge; onOpenFile: (path: string) => void }) {
  if (e.evidence.length === 0) return null;
  return (
    <ul className="mt-1.5 space-y-1.5 text-micro text-faint">
      {e.evidence.map((x) => (
        <li key={`${x.from}>${x.to}`}>
          <div>
            <FileButton path={x.from} onOpenFile={onOpenFile} />
          </div>
          <div className="pl-3">
            imports {x.package ? <span className="font-mono text-muted">{x.to}</span> : <FileButton path={x.to} onOpenFile={onOpenFile} />}
          </div>
        </li>
      ))}
      {e.imports > e.evidence.length && !e.evidence.every((x) => x.package) ? <li>and {plural(e.imports - e.evidence.length, "more import")}</li> : null}
    </ul>
  );
}

/** One arrow: whether the code shows it, in words, with the imports behind it or the reason there are none. */
function Arrow({ diagram: d, edge: e, onSelect, onOpenFile }: { diagram: ArchitectureDiagram; edge: ArchitectureEdge; onSelect: (id: string | null) => void; onOpenFile: (path: string) => void }) {
  const label = (id: string) => d.nodes.find((n) => n.id === id)?.label ?? id;
  const end = (id: string) => (
    <button type="button" onClick={() => onSelect(id)} className="font-semibold text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
      {label(id)}
    </button>
  );
  const detected = e.origin === "detected";
  return (
    <>
      <div>
        <p className="text-micro font-semibold text-muted">Arrow</p>
        <h3 className="mt-1 text-section font-semibold text-fg">
          {label(e.from)} uses {label(e.to)}
        </h3>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-meta">
          {end(e.from)}
          <ArrowRight aria-hidden className="size-3.5 text-faint" />
          {end(e.to)}
        </p>
      </div>
      <section aria-label="Where this arrow comes from" className={cn("!my-4 rounded-r-control border-l-2 !px-3.5 !py-3", detected ? "border-ok bg-ok-soft" : "border-dashed border-interp bg-interp-soft")}>
        <p className={cn("flex items-center gap-2 text-meta font-semibold", detected ? "text-ok" : "text-interp")}>
          {detected ? <CheckCircle2 aria-hidden className="size-4" /> : <Sparkles aria-hidden className="size-4" />}
          {originText(e)}
        </p>
        <p className="mt-1.5 text-meta text-muted">
          {detected
            ? "Buddy found these imports in the indexed code, so this arrow is a fact about the code, not a guess."
            : "Only the model drew this arrow: no import in the indexed code shows it. Imports don't show every dependency (network calls, events, configuration), so it may still be right; check before relying on it."}
          {e.addedByBuddy ? " The model left it out; Buddy added it because the imports show it." : ""}
        </p>
      </section>
      {e.label ? (
        <section>
          <h4 className="text-meta font-semibold text-fg">{d.model !== null ? "The model's label" : "Label"}</h4>
          <p className={cn("mt-0.5", d.model !== null ? "text-interp" : "text-muted")}>{e.label}</p>
        </section>
      ) : null}
      {e.evidence.length > 0 ? (
        <section>
          <h4 className="text-meta font-semibold text-fg">The imports behind it</h4>
          <Evidence edge={e} onOpenFile={onOpenFile} />
        </section>
      ) : null}
    </>
  );
}

function About({ diagram: d }: { diagram: ArchitectureDiagram }) {
  const detected = d.edges.filter((e) => e.origin === "detected").length;
  return (
    <>
      {d.madeBy === "buddy" ? (
        <section>
          <h3 className="text-meta font-semibold text-fg">How it was made</h3>
          <p className="mt-1 text-muted">{d.explanation}</p>
        </section>
      ) : (
        <section>
          <h3 className="text-meta font-semibold text-fg">In the model's words</h3>
          {d.explanation ? <p className="mt-1 text-muted">{d.explanation}</p> : <p className="mt-1 text-faint">The model gave no overview.</p>}
          {d.instructions ? <p className="mt-2 text-faint">You asked: {d.instructions}</p> : null}
        </section>
      )}

      <section>
        <h3 className="text-meta font-semibold text-fg">Checked against the code</h3>
        <p className="mt-1 text-muted">
          {detected} of {plural(d.edges.length, "arrow")} {detected === 1 ? "is" : "are"} shown by imports in the code.{" "}
          {d.model === null
            ? "Each component is a file, named after it; select one to see the evidence behind its arrows."
            : "The components, their names and descriptions are the model's reading; select one to see the evidence behind its arrows."}
        </p>
        <p className="mt-1 text-muted">
          {d.coverage.inComponents} of {plural(d.coverage.codeFiles, "code file")} are in a component.
        </p>
      </section>

      {d.adjustments.length > 0 ? (
        <section>
          <h3 className="text-meta font-semibold text-fg">What Buddy changed</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted marker:text-faint">
            {d.adjustments.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <Sent context={d.context} />
    </>
  );
}

function Sent({ context: c }: { context: ArchitectureDiagram["context"] }) {
  if (!c) {
    return (
      <section className="text-faint">
        <h3 className="text-meta font-semibold text-fg">What was sent</h3>
        <p className="mt-1">Nothing was sent to a model: Buddy drew it from the file index and the imports it found.</p>
      </section>
    );
  }
  const sent = [`${plural(c.folders, "folder description")}`, ...(c.readme ? ["the README's opening"] : []), ...(c.codeNames ? ["exported and package names"] : [])];
  return (
    <section className="text-faint">
      <h3 className="text-meta font-semibold text-fg">What was sent</h3>
      <p className="mt-1">
        Sent to {c.local ? "a model on this computer" : "a cloud model"}: {sent.join(", ")}.
        {c.withheld.length > 0 ? ` Kept back by the data controls: ${listed(c.withheld.map((w: DataCategory) => CATEGORY_LABELS[w].toLowerCase()))}.` : ""}
        {c.foldersLeftOut > 0 ? ` ${sentence(plural(c.foldersLeftOut, "smaller folder"))} didn't fit the model's context window.` : ""}
        {c.excludedPaths > 0 ? ` ${sentence(plural(c.excludedPaths, "code file"))} left out as secret-looking or excluded.` : ""}
      </p>
      <p className="mt-1">
        Took {Math.max(1, Math.round(c.ms / 1000))} s{c.attempts > 1 ? ` and ${c.attempts} attempts` : ""}.
      </p>
    </section>
  );
}

function Component({
  projectId,
  diagram: d,
  id,
  onSelect,
  onOpenFile,
  onOpen,
  onOpenCode,
  onSelectEdge,
}: {
  projectId: string;
  diagram: ArchitectureDiagram;
  id: string;
  onSelect: (id: string | null) => void;
  onOpenFile: (path: string) => void;
  onOpen?: (node: ArchitectureNode) => void;
  onOpenCode?: (node: ArchitectureNode) => void;
  onSelectEdge?: (key: string | null) => void;
}) {
  const n = d.nodes.find((x) => x.id === id)!;
  const label = new Map(d.nodes.map((x) => [x.id, x.label]));
  const group = n.group ? d.groups.find((g) => g.id === n.group) : undefined;
  const out = d.edges.filter((e) => e.from === id);
  const into = d.edges.filter((e) => e.to === id);
  const fileButton = (path: string) => <FileButton path={path} onOpenFile={onOpenFile} />;

  const arrows = (title: string, edges: ArchitectureEdge[], other: (e: ArchitectureEdge) => string, empty: string) => (
    <section>
      <h4 className="font-semibold text-fg">{title}</h4>
      {edges.length === 0 ? (
        <p className="mt-1 text-faint">{empty}</p>
      ) : (
        <ul aria-label={title} className="mt-1.5 space-y-3">
          {edges.map((e) => (
            <li key={`${e.from}>${e.to}`} className={cn("border-l-2 pl-3", e.origin === "detected" ? "border-ok/70" : "border-dashed border-interp/60")}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <button type="button" onClick={() => onSelect(other(e))} className="font-medium text-fg underline-offset-2 hover:underline">
                  {label.get(other(e))}
                </button>
                {e.label ? <span className="text-muted">{e.label}</span> : null}
                {onSelectEdge ? (
                  <button
                    type="button"
                    aria-label={`Inspect the arrow from ${label.get(e.from)} to ${label.get(e.to)}`}
                    onClick={() => {
                      onSelect(null);
                      onSelectEdge(`${e.from}>${e.to}`);
                    }}
                    className="ml-auto text-micro text-faint underline-offset-2 transition-colors hover:text-fg hover:underline"
                  >
                    Inspect
                  </button>
                ) : null}
              </div>
              <p className={cn("text-micro", e.origin === "detected" ? "text-ok" : "text-interp")}>{originText(e)}</p>
              <Evidence edge={e} onOpenFile={onOpenFile} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <>
      <div>
        <h3 className="text-section font-semibold text-fg">{n.label}</h3>
        <p className="text-muted">
          {sentence(KIND_WORDS[n.kind])}
          {group ? ` in ${group.label}` : ""}
        </p>
        {/* a component in the project has a profile, which shows the description labelled with who wrote it */}
        {n.description && n.path === null ? <p className="mt-1.5 text-fg/90">{n.description}</p> : null}
        <p className="mt-1.5 text-faint">
          {n.path && n.pathKind === "file" ? fileButton(n.path) : <span className="font-mono text-micro">{whereText(n)}</span>}
          {n.pathKind === "folder" ? `, ${plural(n.files, "code file")}` : ""}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {n.path !== null && onOpenCode ? (
            <button
              type="button"
              aria-label={`Open the code of ${n.label}`}
              onClick={() => onOpenCode(n)}
              className="inline-flex h-7 items-center gap-1.5 rounded-control border border-line-strong bg-raised px-2.5 text-micro font-medium text-fg transition-colors hover:border-edge hover:bg-hover"
            >
              <FileCode2 className="size-3.5" />
              Open the code
            </button>
          ) : null}
          {n.inside !== null && n.role === "part" && onOpen ? (
            <button
              type="button"
              aria-label={`Go inside ${n.label}`}
              onClick={() => onOpen(n)}
              className="inline-flex h-7 items-center gap-1 rounded-control border border-line-strong bg-raised px-2.5 text-micro font-medium text-fg transition-colors hover:border-edge hover:bg-hover"
            >
              Go inside
              <ChevronRight className="size-3.5" />
            </button>
          ) : null}
        </div>
        {n.inside === "model" && n.role === "part" ? <p className="mt-1.5 text-micro text-faint">Its parts are named by the model, then checked against the code.</p> : null}
        {n.inside === "buddy" && n.role === "part" ? <p className="mt-1.5 text-micro text-faint">Buddy draws its files and the imports between them; no model is needed.</p> : null}
      </div>
      {n.path !== null ? <Profile projectId={projectId} path={n.path} label={n.label} description={n.description} byModel={d.model !== null} onOpenFile={onOpenFile} /> : null}
      {arrows("Uses", out, (e) => e.to, "Nothing, as far as the diagram shows.")}
      {arrows("Used by", into, (e) => e.from, "Nothing, as far as the diagram shows.")}
    </>
  );
}
