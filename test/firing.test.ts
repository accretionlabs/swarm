import assert from "node:assert/strict";
import { test } from "node:test";
import { assay, pickPromotion, scoreAgent } from "../src/assayer.js";
import { breed, seedStrategies } from "../src/evolution.js";
import { assessAgent } from "../src/hypemen.js";
import type { Scored as ScoredRow } from "../src/assayer.js";
import type { AgentNode } from "../src/types.js";

function row(partial: Partial<ScoredRow> & Pick<ScoredRow, "id" | "score">): ScoredRow {
  return {
    slice: partial.id,
    verdict: "PASS",
    evidence: ["evidence"],
    verified: true,
    ...partial,
  };
}

test("hypeman protects a pass and escalates empty or repeated work", () => {
  assert.equal(
    assessAgent({
      status: "pass",
      rageTier: 2,
      nowMs: 10_000,
      stallMs: 1000,
      evidenceCount: 2,
      score: 80,
      verdict: "PASS",
      respawns: 0,
      output: "fine",
    }).action,
    "ok",
  );

  const first = assessAgent({
    status: "running",
    rageTier: 0,
    nowMs: 5,
    stallMs: 1000,
    evidenceCount: 0,
    verdict: "BLOCKED",
    respawns: 0,
    output: "I don't know",
  });
  assert.equal(first.action, "rage");
  assert.ok(first.ragePrompt);

  const second = assessAgent({
    status: "running",
    rageTier: 1,
    nowMs: 5,
    stallMs: 1000,
    evidenceCount: 0,
    verdict: "BLOCKED",
    respawns: 0,
    output: "I don't know",
    outputHash: "abc",
    previousHash: "abc",
  });
  assert.equal(second.action, "fire");
});

test("hypeman fires a stall only after the warnings", () => {
  const nudge = assessAgent({
    status: "running",
    rageTier: 0,
    startedAtMs: 0,
    nowMs: 5_000,
    stallMs: 1000,
    evidenceCount: 0,
    respawns: 0,
  });
  assert.equal(nudge.action, "nudge");
  assert.equal(nudge.tier, 1);

  const fire = assessAgent({
    status: "running",
    rageTier: 2,
    startedAtMs: 0,
    nowMs: 5_000,
    stallMs: 1000,
    evidenceCount: 0,
    respawns: 0,
  });
  assert.equal(fire.action, "fire");
  assert.equal(fire.tier, 3);
});

test("selection: first-pass, rank-all, and best-of", () => {
  const early = row({ id: "early", score: 65, evidence: ["early-only"] });
  const late = row({ id: "late", score: 99, evidence: ["late-only", "shared"] });
  const empty = row({ id: "empty", score: 10, verdict: "BLOCKED", evidence: [], verified: false });

  const first = assay([early, late, empty], "first-pass");
  assert.equal(first.base?.id, "early");

  const best = assay([early, late, empty], "best-of");
  assert.equal(best.base?.id, "late");
  assert.ok(best.synthesis.grafts.some((g) => g.fromId === "early" && g.text === "early-only"));
  assert.deepEqual(
    best.synthesis.ranked.map((r) => r.id),
    ["late", "early", "empty"],
  );

  const ranked = assay([late, early], "rank-all");
  assert.equal(ranked.base?.id, "late");
  assert.equal(ranked.synthesis.rule, "rank-all");
});

test("a verified pass outscores a confident dump", () => {
  const rich = scoreAgent(
    {
      verdict: "PASS",
      evidence: ["one", "two"],
      sources: [
        { url: "https://example.com/a", claim: "one", verified: true },
        { url: "https://example.com/b", claim: "two", verified: true },
      ],
      output: "A short distilled result with two sourced claims.",
      toolEvidence: [],
    },
    "research",
  );
  const dump = scoreAgent(
    {
      verdict: "PASS",
      evidence: [],
      sources: [{ url: "https://example.com/nope", claim: "nope", verified: false }],
      output: "x".repeat(1900),
      toolEvidence: [],
    },
    "research",
  );
  assert.ok(rich >= 75);
  assert.ok(dump < rich);
});

test("promotion picks the eligible winner under the depth cap", () => {
  const base = {
    caste: "drone" as const,
    parentId: "b",
    generation: 1,
    model: "m",
    prompt: "",
    strategyId: "",
    evidence: ["e"],
    sources: [],
    dropped: [],
    rageTier: 0,
    respawns: 0,
    calls: 0,
    tokens: 0,
    toolEvidence: [],
    verdict: "PASS" as const,
    status: "pass" as const,
    eligibleForPromotion: true,
  };
  const agents = [
    { ...base, id: "low", slice: "low", depth: 1, score: 50 },
    { ...base, id: "deep", slice: "deep", depth: 3, score: 99 },
    { ...base, id: "winner", slice: "winner", depth: 2, score: 88 },
    { ...base, id: "fired", slice: "fired", depth: 1, score: 100, status: "fired" as const },
  ] as AgentNode[];
  const picked = pickPromotion(agents, 3);
  assert.equal(picked?.id, "winner");
});

test("breeding keeps winners and mutates the children", () => {
  const seeds = seedStrategies("roguelikes", ["mechanisms", "prior-art"]);
  seeds[0]!.score = 90;
  seeds[1]!.score = 20;
  const kids = breed(seeds, 2, 2);
  assert.equal(kids.length, 2);
  assert.equal(kids[0]!.generation, 2);
  assert.match(kids[0]!.prompt, /Recombined/);
  assert.ok(kids[0]!.parentIds.includes(seeds[0]!.id));
  assert.match(kids[0]!.prompt, /Attack the opposite assumption|Prefer primary sources|Name the failure|Cut scope|Compare two|If the obvious/);
});
