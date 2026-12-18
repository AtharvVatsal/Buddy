import { AppError } from "../../lib/errors";

/** What a project's model request is for: a diagram of a level, or a flow traced on one diagram. */
export type SlotWork = { kind: "view"; scope: string | null } | { kind: "trace"; viewId: string; question: string };

interface Running {
  work: SlotWork;
  startedAt: number;
  abort: AbortController;
  done: Promise<void>;
}

/**
 * One architecture model request at a time per project, diagram or flow: a small local model can't serve two at once,
 * and two answers racing would make "the newest diagram" ambiguous. Runs in the background; cancelled on shutdown.
 */
export class ModelSlot {
  private readonly runs = new Map<string, Running>();

  constructor(private readonly now: () => number = Date.now) {}

  running(projectId: string): (SlotWork & { startedAt: number }) | null {
    const r = this.runs.get(projectId);
    return r ? { ...r.work, startedAt: r.startedAt } : null;
  }

  /** Why another request can't start for the project now, or null when it can. */
  busyMessage(projectId: string): string | null {
    const r = this.runs.get(projectId);
    if (!r) return null;
    return r.work.kind === "view" ? "A diagram is already being made for this project." : "A flow is already being traced for this project.";
  }

  /**
   * Starts `work` in the background. `onFailure` hears every error except a cancellation; the slot is free again once
   * the work has settled either way.
   */
  run(projectId: string, work: SlotWork, task: (signal: AbortSignal) => Promise<void>, onFailure: (err: unknown) => void): void {
    const busy = this.busyMessage(projectId);
    if (busy) throw AppError.conflict(busy);
    const abort = new AbortController();
    const entry: Running = { work, startedAt: this.now(), abort, done: Promise.resolve() };
    this.runs.set(projectId, entry);
    entry.done = task(abort.signal)
      .catch((err) => {
        if (!abort.signal.aborted) onFailure(err);
      })
      .finally(() => this.runs.delete(projectId));
  }

  /** Resolves when the project's current request, if any, has finished. */
  async settled(projectId: string): Promise<void> {
    await this.runs.get(projectId)?.done;
  }

  async shutdown(): Promise<void> {
    const all = [...this.runs.values()];
    for (const r of all) r.abort.abort();
    await Promise.all(all.map((r) => r.done));
  }
}
