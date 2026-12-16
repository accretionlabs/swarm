import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
    causes: Record<string, number>;
    breakdown: string;
  };
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLED_TASKS = path.resolve(HERE, "..", "benchmarks", "tasks.json");

export interface BenchTask {
  id: string;
  mode: "research" | "refs" | "code" | "ideas";
  topic: string;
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
  return [head, ...body, ...causes].join("\n");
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
