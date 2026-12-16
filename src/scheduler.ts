import { capBlock, type SpendSnap } from "./caps.js";
import { TERMINAL, type AgentNode, type AgentStatus, type Caps } from "./types.js";

export function isTerminal(status: AgentStatus): boolean {
  return TERMINAL.has(status);
}

export interface WaveInput {
  agents: AgentNode[];
  generation: number;
}

/**
 * Deepest pending workers first, so a broodmother rolls up after its drones.
 * Scout, hypeman, assayer, and scribe are not part of the worker wave.
 */
export function nextWave(input: WaveInput): AgentNode[] {
  const pending = input.agents.filter(
    (a) =>
      a.generation === input.generation &&
      a.status === "pending" &&
      (a.caste === "drone" || a.caste === "broodmother"),
  );
  if (pending.length === 0) return [];
  const deepest = Math.max(...pending.map((a) => a.depth));
  return pending.filter((a) => a.depth === deepest);
}

export function liveAgentCount(agents: AgentNode[]): number {
  return agents.filter((a) => a.status !== "dropped").length;
}

export function spawnGate(opts: {
  agents: AgentNode[];
  caps: Caps;
  spend: { calls: number; tokens: number; usd: number };
  startedAt: number;
  now: number;
  depth: number;
}): { ok: true } | { ok: false; reason: string } {
  const snap: SpendSnap = {
    agents: liveAgentCount(opts.agents) + 1,
    calls: opts.spend.calls,
    tokens: opts.spend.tokens,
    usd: opts.spend.usd,
    startedAt: opts.startedAt,
    now: opts.now,
    depth: opts.depth,
  };
  const reason = capBlock(snap, opts.caps);
  if (reason) return { ok: false, reason };
  return { ok: true };
}

/** A dropped worker is a dropout, not a pass. The brood continues with N-1. */
export function markDropout(agent: AgentNode, reason: string, nowIso: string): void {
  agent.status = "dropped";
  agent.finishedAt = nowIso;
  agent.firedReason = reason;
  agent.verdict = "BLOCKED";
  agent.output = `DROPPED: ${reason}`;
}

export function runnableCastes(status: AgentStatus): boolean {
  return status === "pending";
}
