import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { guardPrompt } from "./evolution.js";

export type GenePoolKind = "conventional" | "wild";
export type GeneFamily = "method" | "source" | "structure" | "emotion" | "persona";

export interface Gene {
  id: string;
  text: string;
  pool: GenePoolKind;
  family: GeneFamily;
  parents: string[];
  generation: number;
  uses: number;
  wins: number;
  fires: number;
  fitness: number;
  /** True if this gene was born wild, even after it joins the conventional pool. */
  wildOrigin?: boolean;
}

export interface GenePool {
  version: 1;
  genes: Gene[];
}

export interface GenomeDraw {
  geneIds: string[];
  wild: boolean;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLED_POOL = path.resolve(HERE, "..", "genepool.seed.json");

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parsePool(text: string): GenePool {
  const raw = JSON.parse(text) as GenePool;
  if (!raw || !Array.isArray(raw.genes)) throw new Error("gene pool is missing genes");
  return { version: 1, genes: raw.genes.map((g) => ({ ...g, parents: g.parents ?? [] })) };
}

export function loadPool(cwd: string): GenePool {
  const local = path.join(cwd, "genepool.json");
  const file = existsSync(local) ? local : BUNDLED_POOL;
  return parsePool(readFileSync(file, "utf8"));
}

export function savePool(file: string, pool: GenePool): void {
  writeFileSync(file, `${JSON.stringify(pool, null, 2)}\n`);
}

export function composePrompt(topic: string, slice: string, genes: Gene[]): string {
  const bits = genes.map((g) => g.text.trim()).filter(Boolean);
  const base = `Slice ${slice} of: ${topic}. Standalone brief. Distill. Cite only what you were given or fetched. ${bits.join(" ")}`.trim();
  return guardPrompt(base, base);
}

function pick<T>(list: T[], rng: () => number): T {
  return list[Math.floor(rng() * list.length)]!;
}

/** About `wildness` of genomes include at least one wild gene. Default 0.2. */
export function drawGenome(pool: GenePool, wildness: number, rng: () => number): GenomeDraw {
  const conventional = pool.genes.filter((g) => g.pool === "conventional");
  const wilds = pool.genes.filter((g) => g.pool === "wild");
  const wild = rng() < clamp01(wildness) && wilds.length > 0;
  const count = 2 + (rng() < 0.5 ? 1 : 0);
  const ids: string[] = [];
  if (wild) ids.push(pick(wilds, rng).id);
  let guard = 0;
  while (ids.length < count && guard++ < 12) {
    const src = conventional.length ? conventional : pool.genes;
    const id = pick(src, rng).id;
    if (!ids.includes(id)) ids.push(id);
  }
  return { geneIds: ids, wild };
}

export function crossover(a: string[], b: string[], rng: () => number): string[] {
  if (a.length === 0) return [...b];
  if (b.length === 0) return [...a];
  const cutA = 1 + Math.floor(rng() * a.length);
  const cutB = Math.floor(rng() * b.length);
  return [...new Set([...a.slice(0, cutA), ...b.slice(cutB)])].slice(0, 4);
}

export interface MutateResult {
  geneIds: string[];
  created?: Gene;
}

/** Local mutator. An LLM mutator can replace `created.text` before the gene is stored. */
export function localMutate(pool: GenePool, genome: string[], rng: () => number, reflection: string): MutateResult {
  const ids = [...genome];
  const roll = rng();
  if (roll < 0.34 && ids.length > 1) {
    ids.splice(Math.floor(rng() * ids.length), 1);
    return { geneIds: ids };
  }
  if (roll < 0.67) {
    const extra = pool.genes.filter((g) => g.pool === "wild" && !ids.includes(g.id));
    if (extra.length) ids.push(pick(extra, rng).id);
    return { geneIds: ids };
  }
  const parent = pool.genes.find((g) => g.id === ids[0]);
  const why = reflection.replace(/\s+/g, " ").trim().slice(0, 80);
  const created: Gene = {
    id: `g-m-${pool.genes.length + 1}-${Math.floor(rng() * 1_000_000)}`,
    text: `${parent?.text ?? "Look again."} ${why ? `Account for: ${why}` : "Try an untested angle."}`.slice(0, 280),
    pool: "wild",
    family: parent?.family ?? "method",
    parents: parent ? [parent.id] : [],
    generation: (parent?.generation ?? 1) + 1,
    uses: 0,
    wins: 0,
    fires: 0,
    fitness: 0,
    wildOrigin: true,
  };
  if (ids.length) ids[0] = created.id;
  else ids.push(created.id);
  return { geneIds: ids, created };
}

export function geneById(pool: GenePool, id: string): Gene | undefined {
  return pool.genes.find((g) => g.id === id);
}

export interface FitnessRow {
  geneIds: string[];
  fired: boolean;
  heldOut: number;
}

/** Update per-gene fitness. A wild gene that wins on verification joins the conventional pool. */
export function settlePool(pool: GenePool, rows: FitnessRow[]): string[] {
  const breakthroughs: string[] = [];
  for (const row of rows) {
    for (const id of row.geneIds) {
      const gene = geneById(pool, id);
      if (!gene) continue;
      gene.uses += 1;
      if (row.fired) gene.fires += 1;
      if (!row.fired && row.heldOut >= 20) gene.wins += 1;
      gene.fitness = gene.uses === 0 ? 0 : gene.wins / gene.uses;
      const won = gene.wins >= 1 && gene.fitness >= 0.5 && !row.fired && row.heldOut >= 20;
      if (won && gene.pool === "wild") {
        gene.pool = "conventional";
        gene.wildOrigin = true;
        breakthroughs.push(gene.id);
      }
    }
  }
  return [...new Set(breakthroughs)];
}

export function stampStrategies(
  strategies: { geneIds?: string[]; wild?: boolean; prompt: string; angle: string }[],
  pool: GenePool,
  topic: string,
  wildness: number,
  rng: () => number,
): void {
  for (const strategy of strategies) {
    const draw = drawGenome(pool, wildness, rng);
    strategy.geneIds = draw.geneIds;
    strategy.wild = draw.wild;
    const genes = draw.geneIds.map((id) => geneById(pool, id)).filter((g): g is Gene => Boolean(g));
    strategy.prompt = composePrompt(topic, strategy.angle, genes);
  }
}

export function breedGenes(
  parentGeneIds: string[][],
  pool: GenePool,
  topic: string,
  slice: string,
  wildness: number,
  rng: () => number,
  reflection: string,
): { geneIds: string[]; wild: boolean; prompt: string } {
  let ids =
    parentGeneIds.length >= 2
      ? crossover(parentGeneIds[0]!, parentGeneIds[1]!, rng)
      : parentGeneIds[0]
        ? [...parentGeneIds[0]]
        : drawGenome(pool, wildness, rng).geneIds;
  if (rng() < clamp01(wildness)) {
    const wilds = pool.genes.filter((g) => g.pool === "wild" && !ids.includes(g.id));
    if (wilds.length) ids = [...ids, pick(wilds, rng).id].slice(0, 4);
  }
  const mutated = localMutate(pool, ids, rng, reflection);
  if (mutated.created) pool.genes.push(mutated.created);
  const genes = mutated.geneIds.map((id) => geneById(pool, id)).filter((g): g is Gene => Boolean(g));
  return {
    geneIds: mutated.geneIds,
    wild: genes.some((g) => g.pool === "wild" || g.wildOrigin),
    prompt: composePrompt(topic, slice, genes),
  };
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0.2;
  return Math.min(1, Math.max(0, n));
}

/** seam: a future global pool imports and exports this same pack. No network. */
export function exportPack(pool: GenePool): string {
  return `${JSON.stringify({ version: 1, genes: pool.genes }, null, 2)}\n`;
}

export function importPack(pool: GenePool, text: string): GenePool {
  const incoming = parsePool(text);
  const have = new Set(pool.genes.map((g) => g.id));
  for (const gene of incoming.genes) {
    if (!have.has(gene.id)) pool.genes.push(gene);
  }
  return pool;
}
