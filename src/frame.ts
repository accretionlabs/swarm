import type { Mode, SelectionRule } from "./types.js";

const CODE_RE = /\b(build|implement|fix|refactor|bug|code|script|function|api|library)\b/i;
const REFS_RE = /\b(image|images|link|links|reference|references|examples?|repos?|papers?|screenshots?)\b/i;
const IDEAS_RE = /\b(idea|ideas|brainstorm|names?|concepts?|what if|angles?)\b/i;

/** Scout's cheap guess when nobody named a mode. The LLM scout may override it. */
export function inferMode(topic: string): Mode {
  if (CODE_RE.test(topic)) return "code";
  if (REFS_RE.test(topic)) return "refs";
  if (IDEAS_RE.test(topic)) return "ideas";
  return "research";
}

export function frameFor(mode: Mode, selection: SelectionRule): { donePredicate: string; shape: string } {
  const shape =
    mode === "code"
      ? `race: ${selection}. Parallel attempts, then graft the strongest pieces onto the base.`
      : mode === "ideas"
        ? `partition + ${selection}. Distinct angles, then rank and keep the sharp ones.`
        : `partition + ${selection}. Every slice stands alone. Coverage, then a single report.`;

  const donePredicate = {
    research:
      "Every slice has a warden-verified source that supports its claim, or an explicit gap. No unverified citation in the report.",
    refs: "Every slice has a resolved URL that supports the pointer, or an explicit gap. Dead links are dropped.",
    code: "The base attempt has a sandbox command that exited 0, or an explicit gap naming the failure. Model-claimed success does not count.",
    ideas: "A ranked list of distinct ideas, each with one line of rationale and evidence. Duplicates and empty rants are fired.",
  }[mode];

  return { donePredicate, shape };
}

export const SLICE_BANK: Record<Mode, string[]> = {
  research: [
    "mechanisms",
    "prior-art",
    "counterargument",
    "numbers",
    "primary-sources",
    "failure-modes",
  ],
  refs: [
    "canonical-links",
    "images",
    "repos",
    "papers",
    "counterexamples",
    "failure-modes",
  ],
  code: [
    "attempt-a",
    "attempt-b",
    "attempt-c",
    "edge-cases",
    "failure-modes",
  ],
  ideas: [
    "mechanisms",
    "inversions",
    "stolen-from-other-fields",
    "names",
    "failure-modes",
  ],
};

export function sanitizeMode(value: unknown, fallback: Mode): Mode {
  if (value === "research" || value === "refs" || value === "code" || value === "ideas") return value;
  return fallback;
}

export function sanitizeSlices(value: unknown, mode: Mode): string[] {
  const bank = SLICE_BANK[mode];
  if (!Array.isArray(value)) return bank;
  const clean = value
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/\s+/g, "-").slice(0, 40))
    .filter((s) => s.length >= 2);
  const unique = [...new Set(clean)].slice(0, 8);
  if (unique.length < 2) return bank;
  // Always keep a failure-modes arm so a useless specialist can be detected and fired.
  if (!unique.includes("failure-modes")) unique.push("failure-modes");
  return unique.slice(0, 8);
}
