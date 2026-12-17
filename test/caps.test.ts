import assert from "node:assert/strict";
import { test } from "node:test";
import { capBlock, DEFAULTS, effectiveCaps, RUNAWAY, type SpendSnap } from "../src/caps.js";

function snap(over: Partial<SpendSnap> = {}): SpendSnap {
  return {
    agents: 1,
    calls: 0,
    tokens: 0,
    usd: 0,
    startedAt: 0,
    now: 1,
    depth: 1,
    ...over,
  };
}

test("defaults are generous and finite", () => {
  const { caps } = effectiveCaps();
  assert.equal(caps.maxAgents, DEFAULTS.agents);
  assert.equal(caps.maxDepth, DEFAULTS.depth);
  assert.equal(caps.maxUsd, DEFAULTS.budgetUsd);
  assert.equal(caps.noLimits, false);
  assert.ok(caps.maxAgents < RUNAWAY.maxAgents);
});

test("--no-limits raises caps and keeps the runaway kill switch", () => {
  const { caps, notes } = effectiveCaps({ noLimits: true, agents: 50_000, depth: 100, budgetUsd: 9_999_999 });
  assert.equal(caps.maxAgents, RUNAWAY.maxAgents);
  assert.equal(caps.maxDepth, RUNAWAY.maxDepth);
  assert.equal(caps.maxUsd, RUNAWAY.maxUsd);
  assert.equal(caps.noLimits, true);
  assert.ok(notes.some((n) => n.includes("kill switch")));
});

test("soft ceiling clamps a huge swarm when limits are on", () => {
  const { caps, notes } = effectiveCaps({ agents: 800, depth: 20 });
  assert.equal(caps.maxAgents, 500);
  assert.equal(caps.maxDepth, 8);
  assert.ok(notes.length > 0);
});

test("capBlock stops calls, money, depth, and the wall clock", () => {
  const { caps } = effectiveCaps({ agents: 10, budgetUsd: 5, maxCalls: 3 });
  assert.equal(capBlock(snap({ calls: 3 }), caps), "call cap 3");
  assert.match(capBlock(snap({ usd: 5 }), caps) ?? "", /budget/);
  assert.match(capBlock(snap({ depth: 9 }), caps) ?? "", /depth/);
  assert.match(capBlock(snap({ now: caps.wallMs + 1 }), caps) ?? "", /wall clock/);
  assert.equal(capBlock(snap(), caps), null);
});

test("a hand-built cap cannot outrun the kill switch", () => {
  const caps = {
    ...effectiveCaps({ noLimits: true }).caps,
    maxDepth: 100,
    maxCalls: 1_000_000,
    maxUsd: 1_000_000,
    wallMs: 99 * 60 * 60 * 1000,
  };
  assert.match(capBlock(snap({ depth: 13 }), caps) ?? "", /runaway depth/);
  assert.match(capBlock(snap({ calls: RUNAWAY.maxCalls }), caps) ?? "", /runaway call/);
  assert.match(capBlock(snap({ usd: RUNAWAY.maxUsd }), caps) ?? "", /runaway budget/);
});
