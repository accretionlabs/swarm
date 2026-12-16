import type { Strategy } from "./types.js";

/** Deliberate mutations. Index-stable so a generation is reproducible. */
export const MUTATIONS = [
  "Attack the opposite assumption.",
  "Prefer primary sources over summaries.",
  "Name the failure mode first.",
  "Cut scope to one mechanism and go deep.",
  "Compare two concrete artifacts, not abstractions.",
  "If the obvious source is blocked, switch source class and continue.",
] as const;

/** Hard caps so a lucky generation cannot bloat the prompt. */
export const PROMPT_MAX_CHARS = 900;
export const PROMPT_GROWTH_CHARS = 180;
/** Held-out (verification-only) score must clear the parent by this much. */
export const PROMOTE_MARGIN = 5;

export const KEY_INSTRUCTIONS = [
  "Cite only what you were given or fetched.",
  "Do not invent citations.",
  "Never bypass auth, paywalls, or captchas.",
] as const;

export function seedStrategies(topic: string, slices: string[]): Strategy[] {
  return slices.map((slice, i) => ({
    id: `strat-g1-${i + 1}`,
    generation: 1,
    prompt: `Slice ${slice} of: ${topic}. Standalone brief. Distill. Cite only what you were given or fetched.`,
    angle: slice,
    parentIds: [],
    score: 0,
    heldOut: 0,
  }));
}

export function heldOutScore(agent: { sources: { verified: boolean }[]; toolEvidence: string[] }): number {
  const verified = agent.sources.filter((s) => s.verified).length;
  const proved = agent.toolEvidence.some((t) => t.includes("exit 0")) ? 1 : 0;
  return verified * 20 + proved * 30;
}

/** Verification score only. A high rubric with no proof does not promote. */
export function beatsParent(heldOut: number, parentHeldOut: number, margin = PROMOTE_MARGIN): boolean {
  return heldOut >= parentHeldOut + margin;
}

export function reflect(notes: string[]): string {
  const lines = [...new Set(notes.map((n) => n.replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 3);
  if (lines.length === 0) return "";
  return `WHY FIRED: ${lines.map((l) => l.slice(0, 80)).join(" | ")}`.slice(0, 240);
}

/**
 * Keep key lines from the parent. Cap length and per-generation growth.
 * shortcut: the cap is characters, a stand-in for tokens, so we don't re-tokenize every child.
 */
export function guardPrompt(parent: string, child: string): string {
  const keep = KEY_INSTRUCTIONS.filter((line) => parent.includes(line));
  let text = child;
  for (const line of keep) {
    if (!text.includes(line)) text = `${text}\n${line}`;
  }
  const max = Math.min(PROMPT_MAX_CHARS, parent.length + PROMPT_GROWTH_CHARS);
  if (text.length <= max) return text;
  const tail = keep.join("\n");
  const room = Math.max(0, max - (tail.length ? tail.length + 1 : 0));
  const head = text.slice(0, room).replace(/\s+\S*$/, "");
  return `${head}${tail ? `\n${tail}` : ""}`.slice(0, max);
}

/**
 * Keep the top half, then mutate and recombine into `n` children.
 * The winner's angle is the seed. Losers donate a constraint.
 */
export interface BreedOpts {
  /** When no child beat its parent, copy the parent prompt and do not grow it. */
  freeze?: boolean;
  reflections?: string[];
}

/**
 * Recombine winners. Reflections are short failure notes (GEPA-style, not a full optimizer).
 * Prompts pass through the size and key-instruction guard.
 */
export function breed(parents: Strategy[], n: number, generation: number, opts: BreedOpts = {}): Strategy[] {
  const ranked = [...parents].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const keep = ranked.slice(0, Math.max(1, Math.ceil(ranked.length / 2)));
  if (keep.length === 0 || n <= 0) return [];
  const why = reflect(opts.reflections ?? []);
  const kids: Strategy[] = [];
  for (let i = 0; i < n; i++) {
    const a = keep[i % keep.length]!;
    const b = keep[(i + 1) % keep.length]!;
    const mutation = MUTATIONS[(generation + i) % MUTATIONS.length]!;
    const extra = `${why ? `${why}\n` : ""}Recombined with ${b.angle}. ${mutation}`;
    const room = Math.max(0, Math.min(PROMPT_GROWTH_CHARS, PROMPT_MAX_CHARS - a.prompt.length));
    const raw = opts.freeze ? a.prompt : `${a.prompt}\n${extra.slice(0, room)}`;
    kids.push({
      id: `strat-g${generation}-${i + 1}`,
      generation,
      prompt: guardPrompt(a.prompt, raw),
      angle: opts.freeze ? a.angle : `${a.angle}+${mutation.split(" ")[0]!.toLowerCase()}`,
      parentIds: a.id === b.id ? [a.id] : [a.id, b.id],
      score: 0,
      heldOut: 0,
    });
  }
  return kids;
}

export function canCarry(strategy: Strategy, all: Strategy[]): boolean {
  const held = strategy.heldOut ?? 0;
  const parent = strategy.parentIds[0] ? all.find((s) => s.id === strategy.parentIds[0]) : undefined;
  if (!parent) return held >= PROMOTE_MARGIN && strategy.score > 0;
  return beatsParent(held, parent.heldOut ?? 0);
}

export function strategyForSlice(strategies: Strategy[], slice: string, fallback: Strategy | undefined): Strategy | undefined {
  return strategies.find((s) => s.angle === slice || s.prompt.includes(`Slice ${slice}`)) ?? fallback ?? strategies[0];
}
