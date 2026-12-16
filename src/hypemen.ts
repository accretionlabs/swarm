import { createHash } from "node:crypto";

export type RageAction = "ok" | "nudge" | "rage" | "fire";

export interface HypemanDecision {
  action: RageAction;
  tier: 0 | 1 | 2 | 3;
  reason: string;
  ragePrompt?: string;
}

export interface AssessInput {
  status: "pending" | "running" | "pass" | "issues" | "blocked" | "fired" | "dropped" | "promoted";
  rageTier: number;
  startedAtMs?: number;
  nowMs: number;
  stallMs: number;
  output?: string;
  previousHash?: string;
  outputHash?: string;
  evidenceCount: number;
  score?: number;
  verdict?: "PASS" | "ISSUES" | "BLOCKED";
  respawns: number;
}

export const RAGE_PROMPTS = [
  "",
  "NUDGE: You are stalling or thin. Drop the preamble. Change strategy. Return PASS, ISSUES, or BLOCKED with evidence only. No essays.",
  "RAGE: THIS OUTPUT IS USELESS. It repeated itself or brought no evidence. Take an alternate source or an alternate decomposition. Distill, or you are FIRED.",
  "FIRE: You are done. The brood is replacing you. Do not repeat the last answer.",
] as const;

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function rage(tier: 1 | 2 | 3, reason: string, action: "nudge" | "rage" | "fire"): HypemanDecision {
  return { action, tier, reason, ragePrompt: RAGE_PROMPTS[tier] };
}

/**
 * Measured, not vibes. Timeouts, repeated output, empty evidence, and low
 * scores escalate. A PASS with evidence is protected from the hypeman.
 */
export function assessAgent(a: AssessInput): HypemanDecision {
  const winner =
    a.verdict === "PASS" && a.evidenceCount > 0 && (a.score === undefined || a.score >= 60);
  if (winner) return { action: "ok", tier: 0, reason: "holds up" };

  const repeated =
    Boolean(a.outputHash) && Boolean(a.previousHash) && a.outputHash === a.previousHash;
  const empty = a.evidenceCount === 0 && a.verdict !== "PASS" && Boolean(a.output);
  const low = a.score !== undefined && a.score < 30 && a.evidenceCount === 0;
  const stalled =
    a.status === "running" &&
    a.startedAtMs !== undefined &&
    a.nowMs - a.startedAtMs >= a.stallMs &&
    a.evidenceCount === 0;

  if (repeated) {
    if (a.rageTier >= 1 || a.respawns >= 1) {
      return rage(3, "repeated output after a warning", "fire");
    }
    return rage(2, "output repeated", "rage");
  }

  if (low || empty) {
    if (a.rageTier >= 1 || a.respawns >= 1) {
      return rage(3, low ? "score stayed under 30 with no evidence" : "no evidence after a warning", "fire");
    }
    return rage(2, low ? "low score and no evidence" : "no evidence", "rage");
  }

  if (stalled) {
    if (a.rageTier >= 2) return rage(3, "stalled past the second warning", "fire");
    if (a.rageTier >= 1) return rage(2, "still stalled", "rage");
    return rage(1, "stalled past the timeout with nothing to show", "nudge");
  }

  return { action: "ok", tier: 0, reason: "working" };
}
