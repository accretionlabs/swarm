import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { appendLedger, loadTasks, readLedger, renderSvg, renderTable, writeStats, type LedgerRow } from "../src/stats.js";

function row(generation: number, broke: string[] = []): LedgerRow {
  return {
    at: "2026-12-16T00:00:00.000Z",
    runId: "run",
    taskId: "rogue-year",
    generation,
    mode: "research",
    quality: { assayerScore: 40 + generation, verifiedClaimRate: 0.5 },
    speed: { wallMs: 10, timeToFirstVerifiedMs: 4 },
    usage: { calls: 3, tokens: 100, agentsSpawned: 6, fired: 1, promoted: generation > 1 ? 1 : 0 },
    diversity: { uniqueGenes: 4, wildGenesUsed: 1, wildBreakthroughs: broke },
  };
}

test("the ledger is append-only and the chart names a wild breakthrough", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "swarm-stats-"));
  const file = path.join(dir, "swarm-ledger.jsonl");
  appendLedger(file, row(1));
  appendLedger(file, row(2, ["g-last-hope"]));
  const rows = readLedger(file);
  assert.equal(rows.length, 2);
  const table = renderTable(rows);
  assert.match(table, /g-last-hope/);
  assert.match(table, /rogue-year/);
  const svg = renderSvg(rows);
  assert.match(svg, /<polyline/);
  const html = await readFile(writeStats(dir, rows), "utf8");
  assert.match(html, /We are the swarm/);
  assert.match(html, /g-last-hope/);
});

test("benchmark tasks load from the repo seed", () => {
  const tasks = loadTasks("/tmp/swarm-no-benchmarks");
  assert.ok(tasks.length >= 3);
  assert.ok(tasks.some((t) => t.id === "rogue-year"));
});
