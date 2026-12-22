import type { ModelCheck, ModelSettings } from "@buddy/shared";

export function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/** Ollama's names for models it runs on its own servers, though requests go through the local one ("…:120b-cloud"). */
export const looksRemote = (model: string) => /[:-]cloud$/i.test(model.trim());

export interface ReasoningStatus {
  state: "On" | "Off";
  /** Where the endpoint is. Only a check says so: an address that looks local isn't one. */
  place: "local" | "remote" | "unconfirmed" | "unchecked";
  text: string;
}

/**
 * Whether AI reasoning is on and where its requests go. A check proves where the endpoint is, never where the model
 * behind it runs, so that is all this says.
 */
export function reasoningStatus(s: ModelSettings, check: ModelCheck | null): ReasoningStatus {
  const place = !check ? "unchecked" : check.local ? "local" : check.reachable ? "remote" : "unconfirmed";
  const host = s.endpoint ? hostOf(s.endpoint) : "the endpoint";
  const where = {
    unchecked: `Buddy hasn't checked in this visit whether that is this computer.`,
    local: `The endpoint is on this computer; Buddy can't see whether the server there passes the text on to another one.`,
    remote: `That is another machine, so each project's rules for other machines apply.`,
    unconfirmed: `Buddy couldn't confirm that it is this computer, so it treats it as another machine.`,
  }[place];
  if (!s.enabled) {
    if (!s.endpoint || !s.model) return { state: "Off", place, text: "Save an endpoint and a model to use it." };
    return { state: "Off", place, text: `Nothing about your projects is sent to any model. Earlier answers stay readable.${check ? ` Once on, requests go to ${host}. ${where}` : ""}` };
  }
  const text = `Requests go to ${host}. ${where}`;
  return { state: "On", place, text };
}
