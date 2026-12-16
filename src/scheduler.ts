import { capBlock, RUNAWAY, type SpendSnap } from "./caps.js";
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

/**
 * Live population. Fired and dropped agents free their slot.
 * Pass a generation to ignore every other generation, so the cap is not a
 * lifetime total and a small run can still breed.
 */
export function liveAgentCount(agents: AgentNode[], generation?: number): number {
  return agents.filter((a) => {
    if (a.status === "dropped" || a.status === "fired") return false;
    if (generation !== undefined && a.generation !== generation) return false;
    return true;
  }).length;
}

export function spawnGate(opts: {
  agents: AgentNode[];
  caps: Caps;
  spend: { calls: number; tokens: number; usd: number };
  startedAt: number;
  now: number;
  depth: number;
  /** When set, only this generation's living agents count against `--agents`. */
  generation?: number;
}): { ok: true } | { ok: false; reason: string } {
  if (opts.agents.length + 1 > RUNAWAY.maxAgents) {
    return { ok: false, reason: `runaway agent kill switch ${RUNAWAY.maxAgents}` };
  }
  const snap: SpendSnap = {
    agents: liveAgentCount(opts.agents, opts.generation) + 1,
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
