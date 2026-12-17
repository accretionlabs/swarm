import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compareFitness } from "../src/assayer.js";
import { cachingFetch, emptyBoard } from "../src/board.js";
import { championLines, championSkill, fuseGenes } from "../src/champion.js";
import { runSwarm } from "../src/engine.js";
import { loadPool } from "../src/genes.js";
import { decompose, renderSpec, tearGoal } from "../src/interrogator.js";
import { bundledCodebook, encode } from "../src/hivespeak.js";
import { bloatPenalty, falseKillCount, growHitList, slopReason } from "../src/predator.js";
import { claimAppears } from "../src/warden.js";
import type { AgentNode } from "../src/types.js";

function drone(partial: Partial<AgentNode> & Pick<AgentNode, "id">): AgentNode {
  return {
    caste: "drone",
    parentId: null,
    depth: 1,
    generation: 1,
    slice: partial.id,
    model: "mock-cheap",
    prompt: "",
    strategyId: "",
    status: "pass",
    evidence: [],
    sources: [],
    dropped: [],
    rageTier: 0,
    respawns: 0,
    calls: 1,
    tokens: 10,
    toolEvidence: [],
    eligibleForPromotion: true,
    ...partial,
  };
}

test("the interrogator states assumptions and the broodmother gives each slice a finish line", () => {
  const spec = tearGoal("best indie roguelike mechanics");
  assert.ok(spec.questions.length >= 1);
  assert.ok(spec.assumptions.length >= 1);
  assert.match(spec.finishLine, /finding|Finish|gap|limit/i);
  const parts = decompose(spec, ["mechanisms", "prior-art"]);
  assert.equal(parts.length, 2);
  assert.ok(parts.every((part) => part.finishLine.includes(part.name)));
  const wire = encode(renderSpec(spec), bundledCodebook());
  assert.match(wire, /OBJECTIVE:/);
});

test("a citation has to contain the claimed text", () => {
  const body = "Hades uses a hub between runs.";
  assert.equal(claimAppears("Hades uses a hub between runs.", body), true);
  assert.equal(claimAppears("The average clear time is forty minutes exactly.", body), false);
});

test("predators kill unsupported references, grow a hit list, and lose false kills", () => {
  const slop = drone({
    id: "slop",
    output: "invented",
    sources: [{ url: "https://example.com/missing", claim: "invented claim text", verified: false }],
  });
  assert.match(slopReason(slop, [], 20) ?? "", /unsupported reference/);
  const clean = drone({
    id: "clean",
    output: "Hades uses a hub.",
    evidence: ["Hades uses a hub between runs."],
    sources: [{ url: "https://example.com/a", claim: "Hades uses a hub between runs.", verified: true }],
  });
  assert.equal(slopReason(clean, [], 20), null);
  assert.ok(bloatPenalty(`${"word ".repeat(400)} AbstractFactory for future extensibility`, 20) >= 15);
  const list = growHitList(["hallucination"], ["hallucination", "glazing"]);
  assert.deepEqual(list, ["hallucination", "glazing"]);
  const killed = drone({
    id: "oops",
    status: "fired",
    firedReason: "predator: bloat",
    sources: [{ url: "https://example.com/a", claim: "kept", verified: true }],
  });
  assert.equal(falseKillCount([killed, slop]), 1);
});

test("quality outranks a cheaper failure, and tokens break a tie", () => {
  const rich = { id: "rich", slice: "a", score: 80, evidence: ["a long enough finding"], verified: true, tokens: 500, wallMs: 20 };
  const cheapFail = { id: "cheap", slice: "b", score: 20, evidence: [], verified: false, tokens: 5, wallMs: 1 };
  const twin = { id: "twin", slice: "c", score: 80, evidence: ["another finding here"], verified: true, tokens: 100, wallMs: 30 };
  assert.ok(compareFitness(rich, cheapFail) < 0);
  assert.ok(compareFitness(twin, rich) < 0);
});

test("the blackboard serves a page the hive already fetched", async () => {
  const board = emptyBoard();
  let fetches = 0;
  const fetchImpl = cachingFetch(board, async () => {
    fetches += 1;
    return { ok: true, status: 200, url: "https://example.com/a", text: async () => "Hades uses a hub between runs." };
  });
  const first = await fetchImpl("https://example.com/a");
  const second = await fetchImpl("https://example.com/a");
  assert.equal(await first.text(), await second.text());
  assert.equal(fetches, 1);
  assert.equal(board.hits, 1);
});

test("champion fusion writes a skill from the winning genes", () => {
  const pool = loadPool("/tmp/swarm-no-local-pool");
  const ids = fuseGenes(["g-primary", "g-forums"], ["g-cross-check", "g-primary"], () => 0.2);
  assert.ok(ids.length >= 1);
  const skill = championSkill("roguelike mechanics", "One finding and one limit.", championLines(pool, ids));
  assert.match(skill, /name: swarm-champion/);
  assert.match(skill, /Finish line:/);
});

test("a mock run interrogates, fuses a champion, and keeps the predator on the anti-agent", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-v14-"));
  const logs: string[] = [];
  const result = await runSwarm(
    {
      topic: "best indie roguelike mechanics",
      agents: 8,
      depth: 2,
      generations: 2,
      mode: "research",
      provider: "mock",
      interrogate: true,
      workdir,
      cwd: workdir,
    },
    { log: (line) => logs.push(line) },
  );
  const state = result.state!;
  assert.ok(state.agents.some((agent) => agent.caste === "interrogator"));
  assert.ok(state.goal?.finishLine);
  assert.ok((state.components ?? []).length >= 1);
  const skill = await readFile(path.join(state.runDir, "champion", "SKILL.md"), "utf8");
  assert.match(skill, /swarm-champion/);
  assert.match(logs.join("\n"), /QUESTION/);
  assert.ok(state.agents.some((agent) => agent.caste === "anti-agent"));
  assert.equal(typeof state.spend.calls, "number");
  assert.equal(typeof state.spend.tokens, "number");
});
