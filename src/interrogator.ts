import type { GoalComponent, GoalSpec } from "./types.js";

export type { GoalComponent, GoalSpec };

const VAGUE = /\b(best|better|good|some|various|things|stuff|optimize|improve|nice|great)\b/i;

/** Local bad cop. The swarm states its assumptions and keeps going. */
export function tearGoal(topic: string): GoalSpec {
  const questions: string[] = [];
  const assumptions: string[] = [];
  if (VAGUE.test(topic)) {
    questions.push("Which measure decides that the vague term is done?");
    assumptions.push("Done means one concrete finding and one limit per slice.");
  }
  if (/\balways\b/i.test(topic) && /\bnever\b/i.test(topic)) {
    questions.push("The goal says both always and never.");
    assumptions.push("The contradiction is out of scope. Answer the narrower reading.");
  }
  if (!/\b(done|when|must|verify|pass|exit|print)\b/i.test(topic)) {
    questions.push("The goal has no explicit finish line.");
    assumptions.push("Finish line: a check a Warden or a command can confirm, or an explicit gap.");
  }
  if (assumptions.length === 0) assumptions.push("The topic already names the work.");
  return {
    objective: topic.trim(),
    finishLine: assumptions[0] ?? "A verified answer or an explicit gap.",
    checks: ["A claim has a source the Warden accepts, or the slice is an explicit gap."],
    outOfScope: ["Auth walls, paywalls, captchas, sending, posting, and purchasing."],
    assumptions,
    questions,
  };
}

export function renderSpec(spec: GoalSpec): string {
  return [
    "ROLE: interrogator",
    `OBJECTIVE: ${spec.objective}`,
    `FINISH: ${spec.finishLine}`,
    ...spec.checks.map((line) => `CHECK: ${line}`),
    ...spec.outOfScope.map((line) => `OUT: ${line}`),
    ...spec.assumptions.map((line) => `ASSUME: ${line}`),
    ...spec.questions.map((line) => `ASK: ${line}`),
  ].join("\n");
}

/** Broodmother cut. Each component keeps the goal's finish line and names its slice. */
export function decompose(spec: GoalSpec, slices: string[]): GoalComponent[] {
  const names = slices.length ? slices : ["task"];
  return names.map((name) => ({
    name,
    finishLine: `${spec.finishLine} Slice ${name} stands alone.`,
  }));
}

export function mergeSpec(base: GoalSpec, raw: unknown): GoalSpec {
  if (!raw || typeof raw !== "object") return base;
  const row = raw as Record<string, unknown>;
  const text = (key: string, fallback: string) => (typeof row[key] === "string" && row[key] ? (row[key] as string) : fallback);
  const list = (key: string, fallback: string[]) => {
    if (!Array.isArray(row[key])) return fallback;
    const clean = (row[key] as unknown[]).filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    return clean.length ? clean : fallback;
  };
  return {
    objective: text("objective", base.objective),
    finishLine: text("finishLine", base.finishLine),
    checks: list("checks", base.checks),
    outOfScope: list("outOfScope", base.outOfScope),
    assumptions: list("assumptions", base.assumptions),
    questions: base.questions,
  };
}
