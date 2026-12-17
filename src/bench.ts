import { writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { runSwarm } from "./engine.js";
import { execInSandbox } from "./sandbox.js";
import { loadTasks, type BenchTask, type RubricCheck } from "./stats.js";
import type { RunState } from "./types.js";

export interface BenchRow {
  task: string;
  arm: "solo" | "flat" | "swarm";
  score: number;
  detail: string;
  wallMs: number;
  calls: number;
  tokens: number;
}

const ARMS: BenchRow["arm"][] = ["solo", "flat", "swarm"];

export function scoreFacts(claims: string[], facts: string[]): { score: number; detail: string } {
  const matchedFacts = facts.filter((fact) => claims.some((claim) => claim.toLowerCase().includes(fact.toLowerCase())));
  const matchedClaims = claims.filter((claim) => facts.some((fact) => claim.toLowerCase().includes(fact.toLowerCase())));
  const recall = facts.length === 0 ? 0 : matchedFacts.length / facts.length;
  const precision = claims.length === 0 ? 0 : matchedClaims.length / claims.length;
  const f1 = recall + precision === 0 ? 0 : (2 * recall * precision) / (recall + precision);
  return {
    score: Math.round(f1 * 100),
    detail: `recall ${matchedFacts.length}/${facts.length} precision ${matchedClaims.length}/${claims.length}`,
  };
}

export function judgeRubric(text: string, rubric: RubricCheck[]): { score: number; detail: string } {
  if (rubric.length === 0) return { score: 0, detail: "no rubric" };
  const lines = text
    .split(/\n|(?<=\.)\s+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 8);
  const notes: string[] = [];
  let hits = 0;
  for (const check of rubric) {
    let ok = false;
    if (check.kind === "min-lines") ok = lines.length >= (check.n ?? 1);
    else if (check.kind === "unique-lines") ok = new Set(lines.map((line) => line.toLowerCase())).size >= (check.n ?? 1);
    else if (check.kind === "includes") ok = text.toLowerCase().includes((check.text ?? "").toLowerCase());
    if (ok) hits += 1;
    notes.push(`${check.id}:${ok ? "yes" : "no"}`);
  }
  return { score: Math.round((100 * hits) / rubric.length), detail: notes.join(" ") };
}

export async function scoreTask(task: BenchTask, state: RunState): Promise<{ score: number; detail: string }> {
  if (task.tests?.length) {
    const sandbox = path.join(state.runDir, "sandbox");
    let passed = 0;
    for (const test of task.tests) {
      const result = await execInSandbox(sandbox, test.command);
      const blob = `${result.stdout}\n${result.stderr}`;
      if (result.code === 0 && blob.includes(test.expect)) passed += 1;
    }
    return { score: Math.round((100 * passed) / task.tests.length), detail: `${passed}/${task.tests.length} tests` };
  }
  if (task.facts?.length) {
    const claims = state.agents.flatMap((agent) => agent.sources.filter((source) => source.verified).map((source) => source.claim));
    return scoreFacts(claims, task.facts);
  }
  if (task.rubric?.length) {
    const text = state.agents
      .filter((agent) => agent.caste === "drone")
      .map((agent) => [agent.output ?? "", ...agent.evidence].join("\n"))
      .join("\n");
    return judgeRubric(text, task.rubric);
  }
  return { score: state.synthesis?.score ?? 0, detail: "assayer" };
}

export async function runBench(opts: {
  provider: string;
  cwd: string;
  workdir: string;
  agents?: number;
  tasks?: BenchTask[];
  log?: (line: string) => void;
}): Promise<BenchRow[]> {
  const tasks = opts.tasks ?? loadTasks(opts.cwd);
  const agents = opts.agents ?? 6;
  const rows: BenchRow[] = [];
  for (const task of tasks) {
    for (const arm of ARMS) {
      const dir = path.join(opts.workdir, "bench-runs", task.id, arm);
      await mkdir(dir, { recursive: true });
      const started = Date.now();
      const result = await runSwarm(
        {
          topic: task.topic,
          mode: task.mode,
          agents: arm === "solo" ? 4 : agents,
          depth: 2,
          generations: arm === "swarm" ? 2 : 1,
          provider: opts.provider,
          cwd: dir,
          workdir: dir,
          taskId: `${task.id}:${arm}`,
          solo: arm === "solo",
          evolve: arm === "swarm",
          slices: task.slices,
          hivespeak: false,
        },
        { log: opts.log ?? (() => {}) },
      );
      const wallMs = Date.now() - started;
      if (!result.state) {
        rows.push({ task: task.id, arm, score: 0, detail: result.stdout.slice(0, 160) || "no run", wallMs, calls: 0, tokens: 0 });
        continue;
      }
      const graded = await scoreTask(task, result.state);
      rows.push({
        task: task.id,
        arm,
        score: graded.score,
        detail: graded.detail,
        wallMs,
        calls: result.state.spend.calls,
        tokens: result.state.spend.tokens,
      });
    }
  }
  return rows;
}

export function renderBenchTable(rows: BenchRow[]): string {
  const head = "task                arm     score  wall_ms  calls  tokens  detail";
  const body = rows.map((row) =>
    [
      row.task.slice(0, 18).padEnd(18),
      row.arm.padEnd(6),
      String(row.score).padStart(5),
      String(row.wallMs).padStart(8),
      String(row.calls).padStart(6),
      String(row.tokens).padStart(7),
      row.detail,
    ].join(" "),
  );
  return [head, ...body].join("\n");
}

function series(rows: BenchRow[], pick: (row: BenchRow) => number): string {
  if (rows.length === 0) return "";
  const vals = rows.map(pick);
  const max = Math.max(1, ...vals);
  const w = 640;
  const h = 160;
  const step = rows.length === 1 ? 0 : w / (rows.length - 1);
  return vals.map((value, i) => `${Math.round(i * step)},${Math.round(h - (value / max) * (h - 8))}`).join(" ");
}

export function renderBenchHtml(rows: BenchRow[]): string {
  const table = renderBenchTable(rows).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html>
<meta charset="utf-8">
<title>SwarmBench</title>
<style>
  body { font: 14px ui-sans-serif, system-ui; background: #111; color: #eee; margin: 24px; }
  pre { white-space: pre-wrap; }
</style>
<h1>SwarmBench</h1>
<p>Solo, a swarm with no selection, and full Swarm. Numbers are from this run.</p>
<pre>${table}</pre>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 200" width="640" height="200" role="img" aria-label="SwarmBench">
  <rect width="640" height="200" fill="#111"/>
  <text x="8" y="16" fill="#eee" font-size="12" font-family="ui-sans-serif,system-ui">score</text>
  <text x="56" y="16" fill="#fc6" font-size="12" font-family="ui-sans-serif,system-ui">calls</text>
  <text x="104" y="16" fill="#6cf" font-size="12" font-family="ui-sans-serif,system-ui">tokens</text>
  <text x="164" y="16" fill="#f66" font-size="12" font-family="ui-sans-serif,system-ui">time</text>
  <polyline fill="none" stroke="#eee" stroke-width="2" transform="translate(0,28)" points="${series(rows, (row) => row.score)}"/>
  <polyline fill="none" stroke="#fc6" stroke-width="2" transform="translate(0,28)" points="${series(rows, (row) => row.calls)}"/>
  <polyline fill="none" stroke="#6cf" stroke-width="2" transform="translate(0,28)" points="${series(rows, (row) => row.tokens)}"/>
  <polyline fill="none" stroke="#f66" stroke-width="2" transform="translate(0,28)" points="${series(rows, (row) => row.wallMs)}"/>
</svg>
`;
}

export function writeBench(cwd: string, rows: BenchRow[]): string {
  const file = path.join(cwd, "swarm-bench.html");
  writeFileSync(file, renderBenchHtml(rows));
  return file;
}
