import type { AgentNode, Autopsy, Cause, EvoEvent } from "./types.js";
import type { GenePool } from "./genes.js";

export const IMPROVE: Record<Cause, string> = {
  hallucination: "Drop any claim you cannot point at a fetched source.",
  unsupported: "Cite a source the Warden can open, or mark the claim a gap.",
  glazing: "Remove the pep talk. State the evidence and the limit.",
  "off-task": "Answer the slice you were given, not a neighboring one.",
  shallow: "Name one mechanism and one way it fails.",
  timeout: "Return a short PASS, ISSUES, or BLOCKED before the clock.",
  outcompeted: "Keep the one finding a higher-scoring neighbor did not have.",
  "old-age": "Scavenge one proven gene and cut the rest.",
  extinction: "Start from a wild gene and one primary source.",
  starvation: "Bring back one verified claim or do not respawn.",
};

const ROUTINE = new Set<Cause>(["old-age", "starvation", "extinction", "timeout", "outcompeted"]);

export function causeOf(agent: AgentNode): Cause {
  const reason = `${agent.firedReason ?? ""}`.toLowerCase();
  if (reason.includes("extinct")) return "extinction";
  if (reason.includes("aged")) return "old-age";
  if (reason.includes("starv")) return "starvation";
  if (reason.includes("timeout") || reason.includes("stall") || reason.includes("crash")) return "timeout";
  const text = `${agent.output ?? ""} ${agent.prompt}`;
  if (/this is perfect|certainly|last hope|unhinged|everyone else is wrong/i.test(text) && agent.sources.every((s) => !s.verified)) return "glazing";
  if (agent.evidence.length === 0) return "hallucination";
  if (agent.sources.length > 0 && agent.sources.every((s) => !s.verified)) return "unsupported";
  if ((agent.score ?? 0) < 40) return "shallow";
  if ((agent.reality ?? 100) < 70) return "hallucination";
  return "outcompeted";
}

export function autopsyOf(agent: AgentNode, notes: string[] = []): Autopsy {
  const cause = causeOf(agent);
  const warden = agent.dropped.map((d) => d.reason).slice(0, 2).join("; ");
  const evidence = [notes[0], warden, agent.firedReason, `reality ${agent.reality ?? "—"}`, `score ${agent.score ?? "—"}`]
    .filter(Boolean)
    .join(" | ")
    .slice(0, 280);
  return {
    agentId: agent.id,
    generation: agent.generation,
    cause,
    evidence: evidence || "no supporting note",
    genes: [...(agent.geneIds ?? [])],
    improve: IMPROVE[cause],
    routine: ROUTINE.has(cause),
  };
}

export function autopsyBatch(agents: AgentNode[], notes: Map<string, string[]> = new Map()): Autopsy[] {
  return agents.map((agent) => autopsyOf(agent, notes.get(agent.id) ?? []));
}

export function causeBreakdown(autopsies: Autopsy[], generation: number): string {
  const rows = autopsies.filter((a) => a.generation === generation);
  if (rows.length === 0) return "";
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.cause, (counts.get(row.cause) ?? 0) + 1);
  const parts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([cause, n]) => `${Math.round((100 * n) / rows.length)}% ${cause}`);
  return `Gen ${generation}: ${parts.join(", ")}`;
}

/** Implicated genes lose fitness before the next breeding step. */
export function penalizeGenes(pool: GenePool, autopsies: Autopsy[]): void {
  for (const autopsy of autopsies) {
    for (const id of autopsy.genes) {
      const gene = pool.genes.find((g) => g.id === id);
      if (!gene) continue;
      gene.fires += 1;
      const rate = gene.uses > 0 ? gene.wins / gene.uses : gene.fitness;
      gene.fitness = Math.max(0, rate - 0.15);
    }
  }
}

export function improveFor(autopsies: Autopsy[], agentId: string): string {
  return autopsies.find((a) => a.agentId === agentId)?.improve ?? "";
}

/** Every dead drone, including ones born in an earlier generation. */
export function deathsOf(agents: AgentNode[]): AgentNode[] {
  return agents.filter((a) => a.caste === "drone" && (a.status === "fired" || Boolean(a.firedReason)));
}

export function noteFromEvents(events: EvoEvent[], agentId: string): string[] {
  return events.filter((e) => e.detail.includes(agentId) || e.agentId === agentId).map((e) => e.detail);
}
