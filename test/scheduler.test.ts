import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveCaps } from "../src/caps.js";
import { planRoster } from "../src/roster.js";
import { liveAgentCount, markDropout, nextWave, spawnGate } from "../src/scheduler.js";
import type { AgentNode } from "../src/types.js";

function drone(id: string, depth: number, status: AgentNode["status"] = "pending", parentId: string | null = "s-001"): AgentNode {
  return {
    id,
    caste: "drone",
    parentId,
    depth,
    generation: 1,
    slice: id,
    model: "mock-drone",
    prompt: "",
    strategyId: "",
    status,
    evidence: [],
    sources: [],
    dropped: [],
    rageTier: 0,
    respawns: 0,
    calls: 0,
    tokens: 0,
    toolEvidence: [],
    eligibleForPromotion: true,
  };
}

test("nextWave runs the deepest pending workers first", () => {
  const agents = [
    drone("leaf", 2),
    drone("other-leaf", 2),
    drone("parent", 1),
    { ...drone("done", 2, "pass"), caste: "drone" as const },
    { ...drone("watcher", 0), caste: "hypeman" as const, status: "pending" as const },
  ];
  const wave = nextWave({ agents, generation: 1 });
  assert.deepEqual(wave.map((a) => a.id).sort(), ["leaf", "other-leaf"]);
});

test("a second wave is the broodmother after the leaves finish", () => {
  const agents = [drone("leaf", 2, "pass"), drone("parent", 1)];
  agents[1]!.caste = "broodmother";
  const wave = nextWave({ agents, generation: 1 });
  assert.deepEqual(wave.map((a) => a.id), ["parent"]);
});

test("spawnGate refuses a new agent past the cap and past max depth", () => {
  const { caps } = effectiveCaps({ agents: 4, depth: 2 });
  const agents = [drone("a", 1), drone("b", 1), drone("c", 1), drone("d", 1)];
  const over = spawnGate({
    agents,
    caps,
    spend: { calls: 0, tokens: 0, usd: 0 },
    startedAt: 0,
    now: 1,
    depth: 1,
  });
  assert.equal(over.ok, false);
  if (!over.ok) assert.match(over.reason, /agent cap/);

  const deep = spawnGate({
    agents: [drone("a", 1)],
    caps,
    spend: { calls: 0, tokens: 0, usd: 0 },
    startedAt: 0,
    now: 1,
    depth: 3,
  });
  assert.equal(deep.ok, false);
  if (!deep.ok) assert.match(deep.reason, /depth/);
});

test("the cap is the live population of one generation", () => {
  const { caps } = effectiveCaps({ agents: 4, depth: 2 });
  const previous = drone("old", 1, "pass");
  const next = spawnGate({
    agents: [previous],
    caps,
    spend: { calls: 0, tokens: 0, usd: 0 },
    startedAt: 0,
    now: 1,
    depth: 1,
    generation: 2,
  });
  assert.equal(next.ok, true);
  const fired = drone("d", 1, "fired");
  const respawn = spawnGate({
    agents: [drone("a", 1), drone("b", 1), drone("c", 1), fired],
    caps,
    spend: { calls: 0, tokens: 0, usd: 0 },
    startedAt: 0,
    now: 1,
    depth: 1,
    generation: 1,
  });
  assert.equal(respawn.ok, true);
  assert.equal(liveAgentCount([fired, drone("still", 1)], 1), 1);
});

test("dropout keeps the count honest and is not a pass", () => {
  const agent = drone("gone", 1);
  markDropout(agent, "worker vanished", "2026-12-16T00:00:00.000Z");
  assert.equal(agent.status, "dropped");
  assert.equal(agent.verdict, "BLOCKED");
  assert.equal(liveAgentCount([agent, drone("still", 1)]), 1);
});

test("roster for a large swarm nests broodmothers and holds headroom", () => {
  const plan = planRoster({ agents: 24, depth: 3, mode: "research", generations: 2 });
  assert.ok(plan.planned < plan.requested);
  assert.ok(plan.headroom >= 2);
  assert.ok(plan.nodes.some((n) => n.caste === "broodmother"));
  assert.ok(plan.nodes.some((n) => n.caste === "drone" && n.depth === 2));
  assert.ok(plan.nodes.some((n) => n.caste === "warden"));
  assert.ok(plan.estimates.calls > plan.nodes.length);
  const ids = new Set(plan.nodes.map((n) => n.id));
  assert.equal(ids.size, plan.nodes.length);
});
