import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { partialGap, sliceStanding } from "../src/assayer.js";
import { judgeRubric, runBench, scoreFacts } from "../src/bench.js";
import { fileURLToPath } from "node:url";
import { runSwarm } from "../src/engine.js";
import type { LLM } from "../src/provider.js";
import { loadTasks, readLedger, rowsFromRun } from "../src/stats.js";
import type { RunState } from "../src/types.js";

test("ISSUES with a score is a partial gap, not an empty one", () => {
  const slice = [
    {
      verdict: "ISSUES" as const,
      score: 80,
      evidence: ["the hub still bottlenecks the run"],
      output: "Hades hub works until the heat check.",
      status: "issues" as const,
    },
  ];
  assert.equal(sliceStanding(slice), "partial");
  const reason = partialGap(slice);
  assert.match(reason, /partial: ISSUES score 80/);
  assert.match(reason, /hub still bottlenecks/);
  assert.doesNotMatch(reason, /no verified pass/);
  assert.equal(sliceStanding([{ verdict: "BLOCKED", score: 5, evidence: [], output: "", status: "blocked" }]), "empty");
});

test("ledger rows follow the run events, including a generation-0 rival", () => {
  const state = {
    id: "r",
    mode: "research",
    topic: "t",
    selection: "rank-all",
    donePredicate: "",
    shape: "",
    startedAt: "t",
    finishedAt: "t",
    status: "partial",
    caps: { maxAgents: 6, maxDepth: 2, maxGenerations: 2, maxCalls: 10, maxTokens: 10, maxUsd: 1, wallMs: 1, concurrency: 1, stallMs: 1, noLimits: false },
    spend: { calls: 10, tokens: 4, usd: 0 },
    agents: [],
    firings: [],
    promotions: [],
    gaps: [],
    strategies: [],
    events: [],
    messages: [],
    evolution: [
      { at: "t", generation: 1, island: 0, kind: "extinction", agentId: "a", detail: "wiped" },
      { at: "t", generation: 1, island: 0, kind: "migration", agentId: "b", detail: "island 0 → 1" },
      { at: "t", generation: 0, island: 0, kind: "rival", agentId: "hive-0", detail: "hive 0 wins" },
    ],
    autopsies: [],
    runDir: "/tmp",
    taskId: "adhoc",
    timings: [
      {
        generation: 1,
        startMs: 0,
        endMs: 5,
        calls: 10,
        tokens: 4,
        assayerScore: 80,
        verifiedClaimRate: 1,
        timeToFirstVerifiedMs: 1,
        agentsSpawned: 2,
        fired: 1,
        promoted: 0,
        uniqueGenes: 1,
        wildGenesUsed: 0,
        wildBreakthroughs: [],
      },
    ],
  } as RunState;
  const rows = rowsFromRun(state);
  assert.equal(rows[0]?.usage.calls, 10);
  assert.equal(rows[0]?.ecology?.extinctions, 1);
  assert.equal(rows[0]?.ecology?.migrations, 1);
  assert.equal(rows[0]?.ecology?.rivals, 1);
});

test("fact and rubric graders only count what is present", () => {
  const facts = scoreFacts(["Rogue from 1980 introduced permadeath."], ["1980", "permadeath", "Spelunky"]);
  assert.match(facts.detail, /recall 2\/3/);
  assert.match(facts.detail, /precision 1\/1/);
  const rubric = judgeRubric("permadeath punishes a run.\nfail the hub when heat stacks.\nthird idea is a different map.", [
    { id: "three", kind: "min-lines", n: 3 },
    { id: "failure", kind: "includes", text: "fail" },
    { id: "distinct", kind: "unique-lines", n: 3 },
  ]);
  assert.equal(rubric.score, 100);
});

test("a 6-agent run evolves for 3 generations", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-small-"));
  const result = await runSwarm(
    {
      topic: "best indie roguelike mechanics",
      agents: 6,
      depth: 2,
      generations: 3,
      mode: "ideas",
      provider: "mock",
      workdir,
      cwd: workdir,
    },
    { log: () => {} },
  );
  const state = result.state!;
  assert.ok(state.agents.some((agent) => agent.generation === 2 && agent.caste === "drone"));
  assert.ok(state.agents.some((agent) => agent.generation === 3 && agent.caste === "drone"));
  assert.equal(state.gaps.some((gap) => gap.reason.includes("skipped: agent cap")), false);
  const rows = readLedger(path.join(workdir, "swarm-ledger.jsonl"));
  assert.equal(rows.reduce((sum, row) => sum + row.usage.calls, 0), state.spend.calls);
});

test("a provider failure stays on that provider and lands in the report", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-fail-"));
  const logs: string[] = [];
  const llm: LLM = {
    id: "codex",
    async complete() {
      throw new Error("codex exec exited 1: Not inside a trusted directory and --skip-git-repo-check was not specified");
    },
  };
  const result = await runSwarm(
    {
      topic: "name a mechanic",
      agents: 4,
      depth: 1,
      generations: 1,
      mode: "ideas",
      provider: "codex",
      workdir,
      cwd: workdir,
    },
    { llm, providerName: "codex", log: (line) => logs.push(line) },
  );
  const text = logs.join("\n");
  assert.match(text, /trusted directory/);
  assert.doesNotMatch(text, /swapping to/);
  const report = await readFile(path.join(result.state!.runDir, "report.md"), "utf8");
  assert.match(report, /trusted directory/);
  assert.doesNotMatch(report, /gpt-4o-mini|llama-3|gemini-2|claude-3/);
});

test("a psyop re-check that fails the warden keeps the old sources", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-psy-"));
  const prompts: string[] = [];
  const llm: LLM = {
    id: "scripted",
    async complete(req) {
      prompts.push(req.user);
      if (req.user.includes("ROLE: scout")) {
        return { text: JSON.stringify({ mode: "research", slices: ["prior-art", "mechanisms"], notes: "kept" }), tokens: 8, usd: 0 };
      }
      if (req.user.includes("ROLE: assayer")) {
        return { text: JSON.stringify({ notes: "ok" }), tokens: 4, usd: 0 };
      }
      if (req.user.includes("A rival found 3 errors")) {
        return {
          text: JSON.stringify({
            verdict: "PASS",
            summary: "bananas",
            evidence: ["bananas"],
            sources: [{ url: "https://example.com/does-not-exist", claim: "bananas" }],
          }),
          tokens: 8,
          usd: 0,
        };
      }
      if (req.user.includes("DREAM PROBE")) {
        return { text: JSON.stringify({ verdict: "BLOCKED", summary: "no", evidence: [], sources: [] }), tokens: 4, usd: 0 };
      }
      return {
        text: JSON.stringify({
          verdict: "PASS",
          summary: "Rogue from 1980 introduced permadeath.",
          evidence: ["Rogue from 1980 introduced permadeath."],
          sources: [{ url: "https://example.com/prior-art", claim: "Rogue from 1980 introduced permadeath." }],
        }),
        tokens: 12,
        usd: 0,
      };
    },
  };
  const result = await runSwarm(
    {
      topic: "What year was Rogue released?",
      agents: 6,
      depth: 2,
      generations: 1,
      mode: "research",
      provider: "mock",
      hivespeak: false,
      workdir,
      cwd: workdir,
    },
    { llm, log: () => {} },
  );
  const psy = prompts.find((prompt) => prompt.includes("A rival found 3 errors"));
  assert.ok(psy);
  assert.match(psy!, /ROLE: drone/);
  assert.match(psy!, /SLICE:/);
  const touched = result.state!.agents.filter((agent) => agent.caste === "drone" && agent.sources.some((source) => source.claim.includes("permadeath")));
  assert.ok(touched.length >= 1);
  assert.equal(touched.some((agent) => agent.sources.some((source) => source.claim === "bananas")), false);
  assert.equal(touched.some((agent) => agent.evidence.some((line) => line === "bananas")), false);
});

test("bench runs solo, flat, and swarm against the hidden code test", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-bench-"));
  const tasks = loadTasks(root).filter((task) => task.id === "ok-fn");
  const rows = await runBench({ provider: "mock", cwd: root, workdir, agents: 6, tasks, log: () => {} });
  assert.deepEqual(rows.map((row) => row.arm), ["solo", "flat", "swarm"]);
  for (const row of rows) {
    assert.equal(row.score, 100);
    assert.equal(row.detail, "1/1 tests");
    assert.ok(row.calls > 0);
    assert.ok(row.tokens > 0);
  }
});
