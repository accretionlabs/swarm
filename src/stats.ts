import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { EvoEvent, RunState } from "./types.js";

export interface LedgerRow {
  at: string;
  runId: string;
  taskId: string;
  generation: number;
  mode: string;
  quality: { assayerScore: number; verifiedClaimRate: number };
  speed: { wallMs: number; timeToFirstVerifiedMs: number | null };
  usage: { calls: number; tokens: number; agentsSpawned: number; fired: number; promoted: number };
  diversity: { uniqueGenes: number; wildGenesUsed: number; wildBreakthroughs: string[] };
  savings?: { earlyKills: number; cacheHits: number; hitList: number };
  ecology?: {
    flaws: number;
    realityMean: number;
    thefts: number;
    migrations: number;
    extinctions: number;
    deaths: number;
    rebirths: number;
    starved: number;
    psyop: number;
    redeemed: number;
    redeemedMean: number;
    otherMean: number;
    freshMean: number;
    rivals: number;
    causes: Record<string, number>;
    breakdown: string;
  };
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLED_TASKS = path.resolve(HERE, "..", "benchmarks", "tasks.json");

export interface RubricCheck {
  id: string;
  kind: "min-lines" | "includes" | "unique-lines";
  n?: number;
  text?: string;
}

export interface BenchTest {
  name: string;
  command: string;
  expect: string;
}

export interface BenchTask {
  id: string;
  mode: "research" | "refs" | "code" | "ideas";
  topic: string;
  slices?: string[];
  facts?: string[];
  tests?: BenchTest[];
  rubric?: RubricCheck[];
}

export function loadTasks(cwd: string): BenchTask[] {
  const local = path.join(cwd, "benchmarks", "tasks.json");
  const file = existsSync(local) ? local : BUNDLED_TASKS;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { tasks?: BenchTask[] };
  return (parsed.tasks ?? []).filter((t) => t && t.id && t.topic && t.mode);
}

export function appendLedger(file: string, row: LedgerRow): void {
  appendFileSync(file, `${JSON.stringify(row)}\n`, "utf8");
}

export function readLedger(file: string): LedgerRow[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LedgerRow);
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

export function renderTable(rows: LedgerRow[]): string {
  const head = "gen  task                  score  verified  wall_ms  first_ms  calls  fired  promoted  genes  wild  broke";
  const body = rows.map((r) => {
    const task = r.taskId.slice(0, 20).padEnd(20);
    const broke = r.diversity.wildBreakthroughs.join(",") || "-";
    return [
      String(r.generation).padEnd(4),
      task,
      String(r.quality.assayerScore).padStart(5),
      pct(r.quality.verifiedClaimRate).padStart(9),
      String(r.speed.wallMs).padStart(8),
      String(r.speed.timeToFirstVerifiedMs ?? "-").padStart(9),
      String(r.usage.calls).padStart(6),
      String(r.usage.fired).padStart(6),
      String(r.usage.promoted).padStart(9),
      String(r.diversity.uniqueGenes).padStart(6),
      String(r.diversity.wildGenesUsed).padStart(5),
      broke,
    ].join(" ");
  });
  const causes = rows.map((r) => r.ecology?.breakdown).filter(Boolean);
  const last = rows.at(-1)?.savings;
  const savings = last ? [`early_kills ${last.earlyKills}  cache_hits ${last.cacheHits}  hit_list ${last.hitList}`] : [];
  const redeemed = rows
    .filter((r) => (r.ecology?.redeemed ?? 0) > 0)
    .map((r) => {
      const fresh = r.ecology?.freshMean ?? r.ecology?.otherMean ?? 0;
      return `gen ${r.generation} redeemed ${r.ecology!.redeemedMean.toFixed(1)} vs fresh ${fresh.toFixed(1)}`;
    });
  return [head, ...body, ...causes, ...redeemed, ...savings].join("\n");
}

function eventGeneration(event: EvoEvent, last: number): number {
  return event.generation > 0 ? event.generation : last;
}

/** Ledger rows from the run record. Counts come from its events and timings, not a side tally. */
export function rowsFromRun(state: RunState): LedgerRow[] {
  const marks = state.timings ?? [];
  const last = marks.reduce((max, mark) => Math.max(max, mark.generation), 1);
  return [...marks]
    .sort((a, b) => a.generation - b.generation)
    .map((mark) => {
      const events = (state.evolution ?? []).filter((event) => eventGeneration(event, last) === mark.generation);
      const count = (kind: EvoEvent["kind"]) => events.filter((event) => event.kind === kind).length;
      const autopsies = (state.autopsies ?? []).filter((autopsy) => autopsy.generation === mark.generation);
      const causes: Record<string, number> = {};
      for (const autopsy of autopsies) causes[autopsy.cause] = (causes[autopsy.cause] ?? 0) + 1;
      const drones = state.agents.filter((agent) => agent.generation === mark.generation && agent.caste === "drone");
      const realities = drones.map((agent) => agent.reality).filter((n): n is number => n !== undefined);
      const redeemed = drones.filter((agent) => agent.redeemed);
      const fresh = drones.filter((agent) => !agent.redeemed);
      const mean = (list: typeof drones) => (list.length ? list.reduce((n, agent) => n + (agent.score ?? 0), 0) / list.length : 0);
      const parts = Object.entries(causes)
        .sort((a, b) => b[1] - a[1])
        .map(([cause, n]) => `${Math.round((100 * n) / autopsies.length)}% ${cause}`);
      return {
        at: state.finishedAt ?? new Date(mark.endMs).toISOString(),
        runId: state.id,
        taskId: state.taskId ?? "adhoc",
        generation: mark.generation,
        mode: state.mode,
        quality: { assayerScore: mark.assayerScore, verifiedClaimRate: mark.verifiedClaimRate },
        speed: { wallMs: Math.max(0, mark.endMs - mark.startMs), timeToFirstVerifiedMs: mark.timeToFirstVerifiedMs },
        usage: {
          calls: mark.calls,
          tokens: mark.tokens,
          agentsSpawned: mark.agentsSpawned,
          fired: mark.fired,
          promoted: mark.promoted,
        },
        diversity: {
          uniqueGenes: mark.uniqueGenes,
          wildGenesUsed: mark.wildGenesUsed,
          wildBreakthroughs: mark.wildBreakthroughs,
        },
        savings: {
          earlyKills: state.earlyKills ?? 0,
          cacheHits: state.cacheHits ?? 0,
          hitList: (state.hitList ?? []).length,
        },
        ecology: {
          flaws: count("flaw"),
          realityMean: realities.length ? realities.reduce((n, v) => n + v, 0) / realities.length : 0,
          thefts: count("theft"),
          migrations: count("migration"),
          extinctions: count("extinction"),
          deaths: count("death"),
          rebirths: count("rebirth"),
          starved: count("starve"),
          psyop: count("psyop"),
          redeemed: redeemed.length,
          redeemedMean: mean(redeemed),
          otherMean: mean(fresh),
          freshMean: mean(fresh),
          rivals: count("rival"),
          causes,
          breakdown: parts.length ? `Gen ${mark.generation}: ${parts.join(", ")}` : "",
        },
      };
    });
}

function series(rows: LedgerRow[], pick: (r: LedgerRow) => number): string {
  if (rows.length === 0) return "";
  const vals = rows.map(pick);
  const max = Math.max(1, ...vals);
  const w = 640;
  const h = 160;
  const step = rows.length === 1 ? 0 : w / (rows.length - 1);
  return vals
    .map((v, i) => `${Math.round(i * step)},${Math.round(h - (v / max) * (h - 8))}`)
    .join(" ");
}

/** Self-contained chart. No dashboard, no extra library. */
export function renderSvg(rows: LedgerRow[]): string {
  const score = series(rows, (r) => r.quality.assayerScore);
  const verified = series(rows, (r) => r.quality.verifiedClaimRate * 100);
  const fired = series(rows, (r) => r.usage.fired);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 200" width="640" height="200" role="img" aria-label="Swarm stats">
  <rect width="640" height="200" fill="#111"/>
  <text x="8" y="16" fill="#eee" font-size="12" font-family="ui-sans-serif,system-ui">score</text>
  <text x="56" y="16" fill="#fc6" font-size="12" font-family="ui-sans-serif,system-ui">verified %</text>
  <text x="140" y="16" fill="#f66" font-size="12" font-family="ui-sans-serif,system-ui">fired</text>
  <polyline fill="none" stroke="#eee" stroke-width="2" transform="translate(0,28)" points="${score}"/>
  <polyline fill="none" stroke="#fc6" stroke-width="2" transform="translate(0,28)" points="${verified}"/>
  <polyline fill="none" stroke="#f66" stroke-width="2" transform="translate(0,28)" points="${fired}"/>
</svg>`;
}

export function renderHtml(rows: LedgerRow[]): string {
  const table = renderTable(rows).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html>
<meta charset="utf-8">
<title>Swarm stats</title>
<style>
  body { font: 14px ui-sans-serif, system-ui; background: #111; color: #eee; margin: 24px; }
  pre { white-space: pre-wrap; }
</style>
<h1>We are the swarm.</h1>
<p>Usage is tracked so you can see the burn. It is not a budget to shrink.</p>
<pre>${table}</pre>
${renderSvg(rows)}
`;
}

export function writeStats(cwd: string, rows: LedgerRow[]): string {
  const file = path.join(cwd, "swarm-stats.html");
  writeFileSync(file, renderHtml(rows));
  return file;
}
