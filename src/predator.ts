import type { AgentNode } from "./types.js";

const BLOAT = /\b(AbstractFactory|for future extensibility|unused helper)\b/i;

/** Extra length and unused machinery. A short task should not grow a framework. */
export function bloatPenalty(output: string | undefined, taskChars: number): number {
  const len = output?.length ?? 0;
  const budget = Math.max(280, taskChars * 12);
  let penalty = 0;
  if (len > budget * 3) penalty += 25;
  else if (len > budget * 2) penalty += 10;
  if (BLOAT.test(output ?? "")) penalty += 15;
  return penalty;
}

/**
 * Reality Checker kill. A fabricated reference (cited, none verified) dies.
 * The hit list is coroner causes already seen in this run.
 */
export function slopReason(agent: AgentNode, hitList: string[], taskChars: number): string | null {
  const verified = agent.sources.some((source) => source.verified);
  if (agent.sources.length > 0 && !verified) return "predator: unsupported reference";
  if (!verified && bloatPenalty(agent.output, taskChars) >= 25) return "predator: bloat";
  if (hitList.includes("hallucination") && agent.evidence.length === 0 && Boolean(agent.output)) return "predator: hit-list hallucination";
  if (hitList.includes("unsupported") && agent.sources.length > 0 && !verified) return "predator: hit-list unsupported";
  if (hitList.includes("glazing") && /this is perfect|certainly/i.test(agent.output ?? "") && !verified) return "predator: hit-list glazing";
  return null;
}

export function growHitList(list: string[], causes: string[]): string[] {
  return [...new Set([...list, ...causes.filter((cause) => cause.length > 0)])];
}

/** A predator kill of a drone that already had a verified source is a false kill. */
export function falseKillCount(agents: AgentNode[]): number {
  return agents.filter((agent) => (agent.firedReason ?? "").startsWith("predator") && agent.sources.some((source) => source.verified)).length;
}
