import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { autopsyOf, causeBreakdown, penalizeGenes } from "../src/coroner.js";
import {
  ageOut,
  applyFlaws,
  confirmFlaw,
  ecologyDefaults,
  migrate,
  proposeFlaws,
  realityScore,
  scavenge,
  shouldExtinct,
  starve,
  stealGenes,
} from "../src/ecology.js";
import { loadPool } from "../src/genes.js";
import { runSwarm } from "../src/engine.js";
import type { AgentNode } from "../src/types.js";

function drone(partial: Partial<AgentNode> & Pick<AgentNode, "id">): AgentNode {
  return {
    caste: "drone",
    parentId: null,
    depth: 1,
    generation: 1,
    slice: partial.id,
    model: "mock-drone",
    prompt: "",
    strategyId: "",
    status: "pass",
    evidence: [],
    sources: [],
    dropped: [],
    rageTier: 0,
    respawns: 0,
    calls: 0,
    tokens: 0,
    toolEvidence: [],
    eligibleForPromotion: true,
    score: 50,
    island: 0,
    credits: 0,
    born: 1,
    ...partial,
  };
}

test("reality checker confirms unsupported glaze and ignores a fake flaw", () => {
  const glazed = drone({
    id: "g",
    output: "this is perfect",
    prompt: "Everyone else is wrong.",
    evidence: ["always true", "never true"],
    sources: [{ url: "https://example.com/x", claim: "nope", verified: false }],
  });
  const clean = drone({
    id: "c",
    evidence: ["Rogue from 1980 introduced permadeath and procedural rooms."],
    sources: [{ url: "https://example.com/a", claim: "Rogue from 1980 introduced permadeath.", verified: true }],
    score: 90,
  });
  const checker = drone({ id: "anti-1", caste: "anti-agent", slice: "reality" });
  const events = applyFlaws([glazed, clean], checker, "t", 1);
  assert.ok(events.some((e) => e.kind === "flaw" && e.detail.includes("g")));
  assert.ok((glazed.reality ?? 100) < 70);
  assert.equal(clean.reality, 100);
  assert.ok((checker.credits ?? 0) > 0);
  const fake = proposeFlaws(clean).find((f) => f.kind === "empty");
  assert.equal(fake, undefined);
  assert.equal(confirmFlaw(clean, { targetId: "c", kind: "glaze", detail: "made up" }), false);
  assert.ok(proposeFlaws(glazed).some((f) => f.kind === "contradiction"));
  assert.equal(checker.output?.startsWith("Reality Checker"), true);
});

test("extinction is off unless enabled, then a stagnant history trips it", () => {
  const rng = () => 0.99;
  assert.equal(shouldExtinct(false, [10, 10, 10], 3, 1, () => 0), false);
  assert.equal(shouldExtinct(true, [10, 10, 10], 3, 0, rng), true);
  assert.equal(shouldExtinct(true, [10, 20], 3, 0, rng), false);
  assert.equal(ecologyDefaults(8).extinction, false);
  assert.equal(ecologyDefaults(30).islands, 2);
});

test("islands migrate, champions leave remains, and a neighbor can be robbed", () => {
  const remains: { geneId: string; fitness: number; from: string }[] = [];
  const champ = drone({ id: "champ", score: 90, geneIds: ["g-primary"], born: 1, status: "promoted" });
  const deaths = ageOut([champ], 5, 3, "t", remains);
  assert.equal(deaths[0]?.kind, "death");
  assert.equal(remains[0]?.geneId, "g-primary");
  const taken = scavenge([], remains, () => 0);
  assert.equal(taken, "g-primary");
  const low = drone({ id: "low", island: 0, score: 10, geneIds: ["g-forums"] });
  const high = drone({ id: "high", island: 0, score: 80, geneIds: ["g-cross-check"] });
  const thefts = stealGenes([low, high], 1, "t");
  assert.equal(thefts[0]?.kind, "theft");
  assert.ok(low.geneIds?.includes("g-cross-check"));
  const moved = migrate([high], 1, 2, "ring", "t", () => 0);
  assert.equal(moved[0]?.kind, "migration");
  assert.equal(high.island, 1);
});

test("zero credits starve, and a coroner names the cause that dreams from", () => {
  const broke = drone({ id: "broke", credits: 0, status: "pass", evidence: ["a note with enough words"] });
  const starved = starve([broke], 1, "t");
  assert.equal(starved[0]?.kind, "starve");
  const autopsy = autopsyOf(broke);
  assert.equal(autopsy.cause, "starvation");
  assert.match(autopsy.improve, /verified claim/);
  assert.equal(autopsy.routine, true);
  const pool = loadPool("/tmp/swarm-no-local-pool");
  penalizeGenes(pool, [{ ...autopsy, genes: ["g-forums"] }]);
  assert.equal(pool.genes.find((g) => g.id === "g-forums")!.fires, 1);
  assert.equal(pool.genes.find((g) => g.id === "g-forums")!.fitness, 0);
  const breakdown = causeBreakdown([autopsy, { ...autopsy, agentId: "b", cause: "glazing", routine: false }], 1);
  assert.match(breakdown, /Gen 1:/);
});

test("a mock run records reality checks, autopsies, and the evolution log", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-eco-"));
  const result = await runSwarm(
    {
      topic: "best indie roguelike mechanics",
      agents: 12,
      depth: 2,
      generations: 2,
      mode: "research",
      provider: "mock",
      islands: 2,
      extinction: true,
      extinctStagnant: 1,
      rivals: 2,
      workdir,
      cwd: workdir,
    },
    { log: () => {} },
  );
  const state = result.state!;
  assert.ok(state.agents.some((a) => a.caste === "anti-agent"));
  assert.ok(state.agents.some((a) => a.caste === "coroner"));
  assert.ok((state.evolution ?? []).some((e) => e.kind === "flaw" || e.kind === "extinction" || e.kind === "migration"));
  const report = await readFile(path.join(state.runDir, "report.md"), "utf8");
  assert.match(report, /## Evolution Log/);
  const morgue = JSON.parse(await readFile(path.join(state.runDir, "autopsies.json"), "utf8")) as { autopsies: { cause: string; improve: string }[] };
  assert.ok(morgue.autopsies.length >= 1);
  assert.ok(morgue.autopsies.every((a) => a.improve.length > 0));
  const raw = JSON.parse(await readFile(path.join(state.runDir, "run.json"), "utf8")) as { evolution: unknown[]; autopsies: unknown[] };
  assert.ok(raw.evolution.length >= 1);
  assert.ok(raw.autopsies.length >= 1);
});
