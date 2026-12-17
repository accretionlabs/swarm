import { crossover, geneById, type GenePool } from "./genes.js";

export function fuseGenes(a: string[], b: string[], rng: () => number): string[] {
  return crossover(a.length ? a : b, b.length ? b : a, rng);
}

export function championSkill(topic: string, finish: string, lines: string[]): string {
  const safe = topic.replace(/"/g, "'").slice(0, 160);
  const body = lines.length ? lines.map((line) => `- ${line}`).join("\n") : "- Standalone brief. Cite only what was fetched.";
  return `---
name: swarm-champion
description: "Fused winning genome for: ${safe}"
---

# Champion

Finish line: ${finish}

${body}
`;
}

export function championLines(pool: GenePool, geneIds: string[]): string[] {
  return geneIds.map((id) => geneById(pool, id)?.text).filter((text): text is string => Boolean(text));
}
