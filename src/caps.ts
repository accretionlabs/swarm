import type { Caps } from "./types.js";

/** Generous defaults for people who burn tokens on purpose. */
export const DEFAULTS = {
  agents: 24,
  depth: 3,
  generations: 2,
  concurrency: 8,
  budgetUsd: 25,
  maxTokens: 2_000_000,
  maxCalls: 400,
  stallMs: 120_000,
  wallMs: 45 * 60 * 1000,
};

/**
 * Even --no-limits stops here. The brood does not get to loop forever.
 * This is the runaway kill switch.
 */
export const RUNAWAY = {
  maxAgents: 2000,
  maxDepth: 12,
  maxGenerations: 20,
  maxCalls: 20_000,
  maxTokens: 50_000_000,
  maxUsd: 2000,
  wallMs: 2 * 60 * 60 * 1000,
  concurrency: 32,
};

/** Ceiling when --no-limits is off. Still high. The kill switch is higher. */
const SOFT = {
  maxAgents: 500,
  maxDepth: 8,
  maxGenerations: 8,
  maxCalls: 4_000,
  maxTokens: 10_000_000,
  maxUsd: 200,
  concurrency: 16,
};

export interface CapInput {
  agents?: number;
  depth?: number;
  generations?: number;
  concurrency?: number;
  budgetUsd?: number;
  maxTokens?: number;
  maxCalls?: number;
  stallMs?: number;
  noLimits?: boolean;
}

export interface CapClamp {
  caps: Caps;
  notes: string[];
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export function effectiveCaps(input: CapInput = {}): CapClamp {
  const notes: string[] = [];
  const noLimits = Boolean(input.noLimits);
  const ceil = noLimits ? RUNAWAY : SOFT;

  const agentsReq = input.agents ?? (noLimits ? 80 : DEFAULTS.agents);
  const maxAgents = clamp(agentsReq, 2, ceil.maxAgents);
  if (agentsReq > ceil.maxAgents) {
    notes.push(
      noLimits
        ? `agent count clamped to runaway kill switch ${RUNAWAY.maxAgents}`
        : `agent count clamped to ${ceil.maxAgents} (pass --no-limits to raise it; the kill switch is ${RUNAWAY.maxAgents})`,
    );
  }

  const depthReq = input.depth ?? (noLimits ? 6 : DEFAULTS.depth);
  const maxDepth = clamp(depthReq, 1, ceil.maxDepth);
  if (depthReq > ceil.maxDepth) {
    notes.push(`depth clamped to ${maxDepth}`);
  }

  const genReq = input.generations ?? (noLimits ? 4 : DEFAULTS.generations);
  const maxGenerations = clamp(genReq, 1, ceil.maxGenerations);

  const usdReq = input.budgetUsd ?? (noLimits ? RUNAWAY.maxUsd : DEFAULTS.budgetUsd);
  const maxUsd = Math.min(Math.max(0, usdReq), ceil.maxUsd);
  if (usdReq > maxUsd) notes.push(`budget clamped to $${maxUsd}`);

  const tokenReq = input.maxTokens ?? (noLimits ? RUNAWAY.maxTokens : DEFAULTS.maxTokens);
  const maxTokens = clamp(tokenReq, 1, ceil.maxTokens);

  const callDefault = noLimits ? RUNAWAY.maxCalls : Math.max(DEFAULTS.maxCalls, maxAgents * 8);
  const callReq = input.maxCalls ?? callDefault;
  const maxCalls = clamp(callReq, 1, ceil.maxCalls);

  const concReq = input.concurrency ?? (noLimits ? 16 : DEFAULTS.concurrency);
  const concurrency = clamp(concReq, 1, ceil.concurrency);

  const caps: Caps = {
    maxAgents,
    maxDepth,
    maxGenerations,
    maxCalls,
    maxTokens,
    maxUsd,
    wallMs: noLimits ? RUNAWAY.wallMs : DEFAULTS.wallMs,
    concurrency,
    stallMs: input.stallMs && input.stallMs > 0 ? input.stallMs : DEFAULTS.stallMs,
    noLimits,
  };

  if (noLimits) {
    notes.push(
      `no-limits raises caps to ${caps.maxAgents} agents / depth ${caps.maxDepth} / $${caps.maxUsd}. Runaway kill switch still armed at ${RUNAWAY.maxAgents} agents, ${RUNAWAY.maxCalls} calls, $${RUNAWAY.maxUsd}.`,
    );
  }

  return { caps, notes };
}

export interface SpendSnap {
  agents: number;
  calls: number;
  tokens: number;
  usd: number;
  startedAt: number;
  now: number;
  depth: number;
}

/** Returns a reason string when a spawn or another call must not happen. */
export function capBlock(spend: SpendSnap, caps: Caps): string | null {
  if (spend.depth > caps.maxDepth) return `depth cap ${caps.maxDepth}`;
  if (spend.depth > RUNAWAY.maxDepth) return `runaway depth kill switch ${RUNAWAY.maxDepth}`;
  if (spend.agents > caps.maxAgents) return `agent cap ${caps.maxAgents}`;
  if (spend.agents > RUNAWAY.maxAgents) return `runaway agent kill switch ${RUNAWAY.maxAgents}`;
  if (spend.calls >= caps.maxCalls) return `call cap ${caps.maxCalls}`;
  if (spend.calls >= RUNAWAY.maxCalls) return `runaway call kill switch ${RUNAWAY.maxCalls}`;
  if (spend.tokens >= caps.maxTokens) return `token cap ${caps.maxTokens}`;
  if (spend.usd >= caps.maxUsd) return `budget cap $${caps.maxUsd}`;
  if (spend.usd >= RUNAWAY.maxUsd) return `runaway budget kill switch $${RUNAWAY.maxUsd}`;
  if (spend.now - spend.startedAt >= caps.wallMs) return `wall clock ${caps.wallMs}ms`;
  if (spend.now - spend.startedAt >= RUNAWAY.wallMs) return "runaway wall clock";
  return null;
}
