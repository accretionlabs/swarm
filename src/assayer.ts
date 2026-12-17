import type { AgentNode, Graft, SelectionRule, Synthesis, Verdict } from "./types.js";

export interface Scored {
  id: string;
  slice: string;
  score: number;
  verdict?: Verdict;
  evidence: string[];
  verified: boolean;
  tokens?: number;
  wallMs?: number;
}

export const QUALITY_BAR = 60;

/** Quality first. Tokens and time break ties only after the quality bar. */
export function compareFitness(a: Scored, b: Scored): number {
  const pass = (row: Scored) => row.score >= QUALITY_BAR && row.evidence.length > 0;
  const aPass = pass(a);
  const bPass = pass(b);
  if (aPass !== bPass) return aPass ? -1 : 1;
  if (a.score !== b.score) return b.score - a.score;
  if (aPass && bPass) {
    const tokens = (a.tokens ?? 0) - (b.tokens ?? 0);
    if (tokens !== 0) return tokens;
    const wall = (a.wallMs ?? 0) - (b.wallMs ?? 0);
    if (wall !== 0) return wall;
  }
  return a.id.localeCompare(b.id);
}

/** Local rubric. The model judge may comment, but it cannot outvote a failed verification. */
export function scoreAgent(agent: Pick<AgentNode, "verdict" | "evidence" | "sources" | "output" | "toolEvidence">, mode: string): number {
  let score = 0;
  if (agent.verdict === "PASS") score += 40;
  else if (agent.verdict === "ISSUES") score += 20;
  else if (agent.verdict === "BLOCKED") score += 5;

  score += Math.min(30, agent.evidence.length * 10);

  const verified = agent.sources.filter((s) => s.verified).length;
  if (mode === "research" || mode === "refs") score += Math.min(30, verified * 15);
  else score += agent.evidence.length > 0 ? 15 : 0;

  if (mode === "code" && agent.toolEvidence.some((t) => t.includes("exit 0"))) score += 25;

  const len = agent.output?.length ?? 0;
  if (len > 0 && len < 40) score -= 15;
  if (len > 1800) score -= 10;

  return Math.max(0, Math.min(100, score));
}

/**
 * PASS with evidence clears the slice.
 * ISSUES that still have findings are a partial, not an empty gap.
 */
export function sliceStanding(
  agents: Pick<AgentNode, "verdict" | "score" | "evidence" | "output" | "status">[],
): "pass" | "partial" | "empty" {
  const live = agents.filter((a) => a.status !== "fired" && a.status !== "dropped");
  if (live.some((a) => a.verdict === "PASS" && a.evidence.length > 0)) return "pass";
  const issues = live.filter((a) => a.verdict === "ISSUES" && (a.evidence.length > 0 || (a.output ?? "").trim().length > 0));
  return issues.length > 0 ? "partial" : "empty";
}

export function partialGap(agents: Pick<AgentNode, "verdict" | "score" | "evidence" | "output" | "status">[]): string {
  const issues = agents.filter((a) => a.status !== "fired" && a.status !== "dropped" && a.verdict === "ISSUES");
  const best = issues.reduce((max, a) => Math.max(max, a.score ?? 0), 0);
  const findings = issues
    .flatMap((a) => (a.evidence.length > 0 ? a.evidence : [(a.output ?? "").trim()]))
    .filter((line) => line.length > 0)
    .slice(0, 3);
  return `partial: ISSUES score ${best}; ${findings.join("; ") || "findings recorded"}`;
}

export function toScored(agent: AgentNode): Scored {
  return {
    id: agent.id,
    slice: agent.slice,
    score: agent.score ?? 0,
    verdict: agent.verdict,
    evidence: agent.evidence,
    verified: agent.sources.some((s) => s.verified) || agent.toolEvidence.length > 0 || agent.evidence.length > 0,
    tokens: agent.tokens,
    wallMs: agent.startedAt && agent.finishedAt ? Math.max(0, Date.parse(agent.finishedAt) - Date.parse(agent.startedAt)) : 0,
  };
}

export interface AssayResult {
  synthesis: Synthesis;
  base: Scored | null;
}

/**
 * first-pass: first verified PASS at the bar.
 * rank-all: score everyone, base is the top, report the ranking.
 * best-of: top score only, then graft unique verified lines from the rest.
 */
export function assay(candidates: Scored[], rule: SelectionRule): AssayResult {
  const ranked = [...candidates].sort(compareFitness);
  const bar = (c: Scored) => c.verdict === "PASS" && c.score >= 60 && c.evidence.length > 0;

  let base: Scored | null = null;
  if (rule === "first-pass") {
    base = candidates.find(bar) ?? ranked.find((c) => c.evidence.length > 0) ?? ranked[0] ?? null;
  } else {
    base = ranked.find(bar) ?? ranked.find((c) => c.evidence.length > 0) ?? ranked[0] ?? null;
  }

  const grafts: Graft[] = [];
  const rejected: { id: string; reason: string }[] = [];
  if (base) {
    const have = new Set(base.evidence);
    for (const other of ranked) {
      if (other.id === base.id) continue;
      if (other.evidence.length === 0 || other.score < 20) {
        rejected.push({ id: other.id, reason: other.evidence.length === 0 ? "no evidence" : "score too low to graft" });
        continue;
      }
      let took = 0;
      for (const line of other.evidence) {
        if (have.has(line)) continue;
        if (took >= 2) break;
        have.add(line);
        grafts.push({ fromId: other.id, text: line });
        took += 1;
      }
      if (took === 0) rejected.push({ id: other.id, reason: "nothing new worth grafting" });
    }
  }

  const synthesis: Synthesis = {
    baseId: base?.id ?? "",
    baseSlice: base?.slice ?? "",
    score: base?.score ?? 0,
    rule,
    grafts,
    rejected,
    ranked: ranked.map((c) => ({ id: c.id, slice: c.slice, score: c.score, verdict: c.verdict })),
    notes: base
      ? `Base ${base.id} (${base.slice}) at ${base.score} under ${rule}. Grafted ${grafts.length} line(s) from the losers.`
      : "No candidate had anything worth keeping.",
  };

  return { synthesis, base };
}

export function pickPromotion(agents: AgentNode[], maxDepth: number): AgentNode | null {
  const eligible = agents.filter(
    (a) =>
      a.caste === "drone" &&
      a.eligibleForPromotion &&
      a.verdict === "PASS" &&
      (a.score ?? 0) >= 75 &&
      a.depth < maxDepth &&
      a.status !== "fired" &&
      a.status !== "dropped" &&
      !a.promotedTo,
  );
  eligible.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.id.localeCompare(b.id));
  return eligible[0] ?? null;
}
