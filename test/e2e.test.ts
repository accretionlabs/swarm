import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runSwarm } from "../src/engine.js";
import { bundledCodebook, decode } from "../src/hivespeak.js";
import type { LLM } from "../src/provider.js";
import type { RunState } from "../src/types.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("mock swarm writes a report with a firing and a promotion", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-run-"));
  const logs: string[] = [];
  const result = await runSwarm(
    {
      topic: "best indie roguelike mechanics",
      agents: 16,
      depth: 3,
      generations: 2,
      mode: "research",
      selection: "best-of",
      provider: "mock",
      workdir,
      cwd: workdir,
    },
    { log: (line) => logs.push(line) },
  );

  assert.equal(result.exitCode, 0);
  assert.ok(result.state);
  const state = result.state;
  const report = await readFile(path.join(state.runDir, "report.md"), "utf8");
  const raw = JSON.parse(await readFile(path.join(state.runDir, "run.json"), "utf8")) as RunState;

  assert.match(report, /We are the swarm/);
  assert.match(report, /## Evolution Log/);
  assert.ok(state.firings.some((f) => f.action === "FIRED"));
  assert.ok(state.promotions.length >= 1);
  assert.ok(raw.firings.some((f) => f.action === "FIRED"));
  assert.ok(raw.promotions.length >= 1);
  assert.ok(raw.agents.some((a) => a.status === "promoted"));

  const droneModel = raw.agents.find((a) => a.caste === "drone")?.model;
  const wardenModel = raw.agents.find((a) => a.caste === "warden")?.model;
  assert.ok(droneModel);
  assert.ok(wardenModel);
  assert.notEqual(droneModel, wardenModel);

  const verified = raw.agents.flatMap((a) => a.sources).filter((s) => s.verified);
  assert.ok(verified.length >= 1);
  assert.ok(verified.every((s) => !s.url.includes("paywall")));
  assert.match(report, /paywall|not bypassed|Dropped citations/);
  assert.ok(state.gaps.length >= 1);
  assert.ok(state.strategies.some((s) => s.generation === 2));
  assert.match(report, /example\.com/);
  assert.doesNotMatch(report, /HIVESPEAK/);
  const coded = state.messages.find((m) => m.kind === "brief" && m.wire.includes("JNI"));
  assert.ok(coded);
  assert.match(decode(coded.wire, bundledCodebook()), /Return JSON only/);
  assert.doesNotMatch(report, /\bJNI\b/);
  assert.match(logs.join("\n"), /FIRE /);
  assert.match(logs.join("\n"), /PROMOTE /);
});

test("dry-run needs no keys and prints a roster", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", path.join(root, "src/cli.ts"), "--dry-run", "24", "best indie roguelike mechanics"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /We are the swarm/);
  assert.match(result.stdout, /DRY RUN/);
  assert.match(result.stdout, /broodmother/);
  assert.match(result.stdout, /estimated calls:/);
  assert.match(result.stdout, /estimated cost:/);
  assert.doesNotMatch(result.stdout, /sk-/);
});

test("code mode counts a sandbox command that exits 0, and fires a drone that will not", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-code-"));
  const llm: LLM = {
    id: "scripted",
    async complete(req) {
      const slice = /SLICE: ([^\n]+)/.exec(req.user)?.[1]?.trim() ?? "slice";
      const file = `${slice.replace(/[^a-z0-9-]/gi, "") || "main"}.js`;
      let text: string;
      if (req.user.includes("ROLE: scout")) {
        text = JSON.stringify({ mode: "code", slices: ["attempt-a", "attempt-b", "edge-cases"], notes: "Race the attempts." });
      } else if (req.user.includes("ROLE: assayer")) {
        text = JSON.stringify({ notes: "Green command wins." });
      } else if (req.user.includes("DRAMA: fire-me")) {
        text = JSON.stringify({ verdict: "BLOCKED", summary: "I don't know", evidence: [], sources: [] });
      } else if (req.user.includes("exec exit 0")) {
        text = JSON.stringify({
          tool: "finish",
          verdict: "PASS",
          summary: `${file} printed ok`,
          evidence: [`${file} exited 0`],
          sources: [],
        });
      } else if (req.user.includes("wrote ")) {
        text = JSON.stringify({ tool: "exec", command: `node ${file}` });
      } else {
        text = JSON.stringify({ tool: "write", path: file, content: "process.stdout.write('ok')\n" });
      }
      return { text, tokens: 40, usd: 0 };
    },
  };
  const result = await runSwarm(
    {
      topic: "build a one-file greeting",
      agents: 12,
      depth: 3,
      generations: 1,
      mode: "code",
      selection: "best-of",
      provider: "mock",
      workdir,
      cwd: workdir,
    },
    { llm, log: () => {} },
  );
  assert.equal(result.exitCode, 0);
  const state = result.state!;
  const proved = state.agents.filter((a) => a.toolEvidence.some((t) => t.includes("exit 0")));
  assert.ok(proved.length >= 1);
  assert.ok(state.firings.some((f) => f.action === "FIRED"));
  assert.equal(proved.some((a) => a.verdict === "PASS"), true);
});

test("resume rewrites the same report without a second firing spree", async () => {
  const workdir = await mkdtemp(path.join(tmpdir(), "swarm-resume-"));
  const first = await runSwarm(
    {
      topic: "best indie roguelike mechanics",
      agents: 12,
      depth: 3,
      generations: 1,
      mode: "ideas",
      provider: "mock",
      workdir,
      cwd: workdir,
    },
    { log: () => {} },
  );
  assert.ok(first.state);
  const before = first.state.firings.length;
  const second = await runSwarm(
    {
      topic: "best indie roguelike mechanics",
      resume: first.state.runDir,
      workdir,
      cwd: workdir,
      provider: "mock",
    },
    { log: () => {} },
  );
  assert.equal(second.exitCode, 0);
  assert.equal(second.state?.firings.length, before);
  const report = await readFile(path.join(first.state.runDir, "report.md"), "utf8");
  assert.match(report, /Evolution Log/);
});
