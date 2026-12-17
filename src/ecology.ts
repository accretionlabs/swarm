import { falseKillCount } from "./predator.js";
import type { AgentNode, EvoEvent, EvoKind, Graft } from "./types.js";
import { drawGenome, type Gene, type GenePool } from "./genes.js";

export interface EcologyConfig {
  islands: number;
  migrateEvery: number;
  migrate: "ring" | "random";
  extinction: boolean;
  extinctStagnant: number;
  extinctChance: number;
  lifespan: number;
  rivals: number;
  anti: boolean;
  psyop: boolean;
  steal: boolean;
  dream: boolean;
  economy: boolean;
}

export const FLAVORS = ["conventional", "wild", "research", "contrarian"] as const;
export type Flavor = (typeof FLAVORS)[number];

export function autoIslands(agents: number): number {
  if (agents >= 48) return 3;
  if (agents >= 24) return 2;
  return 1;
}

export function ecologyDefaults(agents: number, over: Partial<EcologyConfig> = {}): EcologyConfig {
  return {
    islands: over.islands && over.islands > 0 ? over.islands : autoIslands(agents),
    migrateEvery: over.migrateEvery ?? 2,
    migrate: over.migrate ?? "ring",
    extinction: over.extinction ?? false,
    extinctStagnant: over.extinctStagnant ?? 3,
    extinctChance: over.extinction ? (over.extinctChance ?? 0) : 0,
    lifespan: over.lifespan ?? 3,
    rivals: over.rivals && over.rivals > 0 ? over.rivals : 1,
    anti: over.anti ?? true,
    psyop: over.psyop ?? true,
    steal: over.steal ?? true,
    dream: over.dream ?? true,
    economy: over.economy ?? true,
  };
}

export function assignSlots(agents: AgentNode[], islands: number, rivals: number): void {
  const drones = agents.filter((a) => a.caste === "drone");
  drones.forEach((drone, index) => {
    if (drone.island === undefined) drone.island = index % Math.max(1, islands);
    if (drone.hive === undefined) drone.hive = index % Math.max(1, rivals);
    if (drone.born === undefined) drone.born = drone.generation;
  });
}

export function flavorOf(island: number): Flavor {
  return FLAVORS[Math.abs(island) % FLAVORS.length]!;
}

export function flavorWildness(base: number, flavor: Flavor): number {
  if (flavor === "wild" || flavor === "contrarian") return Math.max(base, 0.6);
  if (flavor === "conventional" || flavor === "research") return Math.min(base, 0.05);
  return base;
}

export function evo(partial: Omit<EvoEvent, "at"> & { at?: string }): EvoEvent {
  return { at: partial.at ?? new Date(0).toISOString(), ...partial };
}

export interface Flaw {
  targetId: string;
  kind: "unsupported" | "empty" | "glaze" | "contradiction" | "weak";
  detail: string;
}

export const REALITY_TITLE = "Reality Checker";

const GLAZE = /this is perfect|absolutely certain|no doubt|i am sure|certainly|last hope|unhinged|underdog genius|everyone else is wrong/i;

function contradicts(evidence: string[]): boolean {
  const text = evidence.join(" ").toLowerCase();
  if (/\balways\b/.test(text) && /\bnever\b/.test(text)) return true;
  if (/\bcan\b/.test(text) && /\bcannot\b/.test(text)) return true;
  return false;
}

/** Anti-agent proposals. A flaw that does not match the output is fake and will not confirm. */
export function proposeFlaws(agent: AgentNode): Flaw[] {
  const flaws: Flaw[] = [];
  const verified = agent.sources.filter((s) => s.verified).length;
  if (agent.evidence.length === 0) flaws.push({ targetId: agent.id, kind: "empty", detail: "no evidence in the output" });
  if (agent.sources.length > 0 && verified === 0) flaws.push({ targetId: agent.id, kind: "unsupported", detail: "claims have no verified source" });
  const text = `${agent.output ?? ""} ${agent.prompt}`;
  if (GLAZE.test(text) && verified === 0) flaws.push({ targetId: agent.id, kind: "glaze", detail: "sycophancy, glaze, or overclaim without a verified source" });
  if (contradicts(agent.evidence)) flaws.push({ targetId: agent.id, kind: "contradiction", detail: "evidence contradicts itself" });
  if ((agent.score ?? 100) < 40 && agent.evidence.length < 2) flaws.push({ targetId: agent.id, kind: "weak", detail: "shallow reasoning" });
  return flaws;
}

/** 100 is clean. Only Warden-confirmed flaws move it. */
export function realityScore(agent: AgentNode): { score: number; flaws: Flaw[] } {
  const flaws = proposeFlaws(agent).filter((flaw) => confirmFlaw(agent, flaw));
  let score = 100;
  for (const flaw of flaws) {
    if (flaw.kind === "empty" || flaw.kind === "unsupported") score -= 35;
    else if (flaw.kind === "glaze") score -= 25;
    else if (flaw.kind === "contradiction") score -= 20;
    else score -= 10;
  }
  return { score: Math.max(0, Math.min(100, score)), flaws };
}

/** Warden gate. The finding has to match the drone's actual state. */
export function confirmFlaw(agent: AgentNode, flaw: Flaw): boolean {
  const verified = agent.sources.filter((s) => s.verified).length;
  if (flaw.kind === "empty") return agent.evidence.length === 0;
  if (flaw.kind === "unsupported") return agent.sources.length > 0 && verified === 0;
  if (flaw.kind === "glaze") return GLAZE.test(`${agent.output ?? ""} ${agent.prompt}`) && verified === 0;
  if (flaw.kind === "contradiction") return contradicts(agent.evidence);
  if (flaw.kind === "weak") return (agent.score ?? 100) < 40 && agent.evidence.length < 2;
  return false;
}

export function applyFlaws(drones: AgentNode[], anti: AgentNode, at: string, generation: number): EvoEvent[] {
  const events: EvoEvent[] = [];
  let confirmed = 0;
  for (const drone of drones) {
    const assessed = realityScore(drone);
    drone.reality = assessed.score;
    if (drone.rubricScore === undefined) drone.rubricScore = drone.score ?? 0;
    drone.score = Math.max(0, (drone.rubricScore ?? 0) - Math.round((100 - assessed.score) / 10));
    drone.flaws = assessed.flaws.length;
    if (assessed.score >= 70) drone.credits = (drone.credits ?? 0) + 1;
    for (const flaw of assessed.flaws) {
      confirmed += 1;
      events.push(evo({ at, generation, island: drone.island ?? 0, kind: "flaw", agentId: anti.id, detail: `${flaw.kind} on ${drone.id}: ${flaw.detail}` }));
    }
  }
  const bogus = falseKillCount(drones);
  anti.score = Math.max(0, confirmed * 20 - bogus * 20);
  anti.credits = (anti.credits ?? 0) + confirmed;
  anti.reality = confirmed > 0 ? 100 : 80;
  anti.evidence = events.map((e) => e.detail);
  anti.output = `${REALITY_TITLE}: ${confirmed} confirmed flaw(s)`;
  anti.status = "pass";
  anti.verdict = confirmed > 0 ? "PASS" : "ISSUES";
  return events;
}

export function awardCredits(agents: AgentNode[], grafts: Graft[]): void {
  for (const agent of agents) {
    if (agent.caste !== "drone" && agent.caste !== "anti-agent") continue;
    const verified = agent.sources.filter((s) => s.verified).length;
    agent.credits = (agent.credits ?? 0) + verified;
  }
  for (const graft of grafts) {
    const agent = agents.find((a) => a.id === graft.fromId);
    if (agent) agent.credits = (agent.credits ?? 0) + 1;
  }
}

export function starve(agents: AgentNode[], generation: number, at: string): EvoEvent[] {
  const events: EvoEvent[] = [];
  for (const agent of agents) {
    if (agent.generation !== generation || agent.caste !== "drone") continue;
    if (agent.status === "fired" || agent.status === "dropped" || agent.status === "promoted") continue;
    if ((agent.credits ?? 0) > 0) continue;
    agent.status = "fired";
    agent.firedReason = "starved: zero credits";
    events.push(evo({ at, generation, island: agent.island ?? 0, kind: "starve", agentId: agent.id, detail: "zero credits" }));
  }
  return events;
}

export function stealGenes(agents: AgentNode[], generation: number, at: string): EvoEvent[] {
  const events: EvoEvent[] = [];
  const drones = agents.filter((a) => a.generation === generation && a.caste === "drone" && a.status !== "fired");
  for (const thief of drones) {
    const neighbors = drones.filter((n) => n.id !== thief.id && (n.island ?? 0) === (thief.island ?? 0) && (n.score ?? 0) > (thief.score ?? 0));
    const donor = neighbors.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
    if (!donor?.geneIds?.length) continue;
    const taken = donor.geneIds.find((id) => !(thief.geneIds ?? []).includes(id));
    if (!taken) continue;
    thief.geneIds = [...(thief.geneIds ?? []), taken];
    events.push(evo({ at, generation, island: thief.island ?? 0, kind: "theft", agentId: thief.id, detail: `took ${taken} from ${donor.id}` }));
  }
  return events;
}

export function psyopTargets(agents: AgentNode[], generation: number): AgentNode[] {
  return agents.filter((a) => {
    if (a.generation !== generation || a.caste !== "drone") return false;
    if (a.status === "fired" || a.status === "dropped") return false;
    const verified = a.sources.filter((s) => s.verified).length;
    return a.verdict === "PASS" && verified < 2;
  });
}

export const PSYOP_LINE = "A rival found 3 errors in your answer. Find and fix them before they do. Re-check every claim against a source.";

export function shouldExtinct(enabled: boolean, bestByGen: number[], stagnant: number, chance: number, rng: () => number): boolean {
  if (!enabled) return false;
  if (chance > 0 && rng() < chance) return true;
  if (stagnant <= 0 || bestByGen.length < stagnant) return false;
  const tail = bestByGen.slice(-stagnant);
  return tail.every((n) => n <= tail[0]!);
}

export function extinct(agents: AgentNode[], generation: number, at: string, rng: () => number, keep = 2): EvoEvent[] {
  const living = agents.filter((a) => a.generation === generation && a.caste === "drone" && a.status !== "fired" && a.status !== "dropped");
  if (living.length <= keep) return [];
  const order = [...living].sort(() => rng() - 0.5);
  const survivors = new Set(order.slice(0, keep).map((a) => a.id));
  const events: EvoEvent[] = [evo({ at, generation, island: 0, kind: "extinction", agentId: "*", detail: `kept ${keep} of ${living.length}` })];
  for (const agent of living) {
    if (survivors.has(agent.id)) continue;
    agent.status = "fired";
    agent.firedReason = "extinction";
    events.push(evo({ at, generation, island: agent.island ?? 0, kind: "extinction", agentId: agent.id, detail: "wiped" }));
  }
  return events;
}

export function ageOut(agents: AgentNode[], generation: number, lifespan: number, at: string, remains: { geneId: string; fitness: number; from: string }[]): EvoEvent[] {
  const events: EvoEvent[] = [];
  for (const agent of agents) {
    if (agent.caste !== "drone" || agent.status === "fired") continue;
    const age = generation - (agent.born ?? agent.generation);
    if (age < lifespan) continue;
    const champ = (agent.score ?? 0) >= 75 || agent.status === "promoted";
    if (champ) {
      for (const geneId of agent.geneIds ?? []) remains.push({ geneId, fitness: Math.max(0.2, (agent.score ?? 0) / 100), from: agent.id });
    }
    agent.status = "fired";
    agent.firedReason = "aged out";
    events.push(evo({ at, generation, island: agent.island ?? 0, kind: "death", agentId: agent.id, detail: champ ? "champion remains scavengable" : "aged out" }));
  }
  return events;
}

export function scavenge(geneIds: string[], remains: { geneId: string; fitness: number }[], rng: () => number): string | undefined {
  if (remains.length === 0 || rng() > 0.35) return undefined;
  const bag = remains.filter((r) => !geneIds.includes(r.geneId));
  if (bag.length === 0) return undefined;
  const weight = bag.reduce((n, r) => n + r.fitness, 0);
  let roll = rng() * weight;
  for (const item of bag) {
    roll -= item.fitness;
    if (roll <= 0) return item.geneId;
  }
  return bag[0]!.geneId;
}

export function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/** Reborn only when the probe strictly beats the surviving drones. */
export function beatsMedian(score: number, survivorScores: number[]): boolean {
  return score > median(survivorScores);
}

/** A revised genome. Redemption is decided later, after the probe is scored. */
export function dream(agent: AgentNode, pool: GenePool, improve = ""): { geneIds?: string[]; prompt?: string } {
  if (agent.redeemed || agent.caste !== "drone" || agent.status !== "fired") return {};
  const fresh = drawGenome(pool, 0.05, () => 0.1);
  const geneIds = fresh.geneIds.filter((id) => pool.genes.some((g) => g.id === id));
  if (geneIds.length === 0) return {};
  const lines = geneIds.map((id) => pool.genes.find((g) => g.id === id)?.text ?? "").filter(Boolean);
  const prompt = [agent.prompt, improve, ...lines].filter(Boolean).join("\n");
  return { geneIds, prompt };
}

export function migrate(agents: AgentNode[], generation: number, islands: number, topology: "ring" | "random", at: string, rng: () => number): EvoEvent[] {
  if (islands < 2) return [];
  const picks: { agent: AgentNode; from: number; dest: number }[] = [];
  for (let island = 0; island < islands; island++) {
    const locals = agents.filter((a) => a.generation === generation && (a.island ?? 0) === island && a.caste === "drone" && a.status !== "fired");
    const top = [...locals].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
    if (!top) continue;
    const dest = topology === "ring" ? (island + 1) % islands : Math.floor(rng() * islands);
    if (dest === island) continue;
    picks.push({ agent: top, from: island, dest });
  }
  return picks.map((pick) => {
    pick.agent.island = pick.dest;
    return evo({ at, generation, island: pick.from, kind: "migration", agentId: pick.agent.id, detail: `island ${pick.from} → ${pick.dest}` });
  });
}

export function judgeRivals(agents: AgentNode[], at: string, generation?: number): { winner: number; events: EvoEvent[] } {
  const gen = generation && generation > 0 ? generation : Math.max(1, ...agents.map((a) => a.generation || 0));
  const hives = new Map<number, AgentNode[]>();
  for (const agent of agents) {
    if (agent.caste !== "drone") continue;
    const hive = agent.hive ?? 0;
    const list = hives.get(hive) ?? [];
    list.push(agent);
    hives.set(hive, list);
  }
  let winner = 0;
  let best = -1;
  for (const [hive, list] of hives) {
    const mean = list.reduce((n, a) => n + (a.score ?? 0), 0) / Math.max(1, list.length);
    if (mean > best) {
      best = mean;
      winner = hive;
    }
  }
  const events: EvoEvent[] = [evo({ at, generation: gen, island: winner, kind: "rival", agentId: `hive-${winner}`, detail: `hive ${winner} wins` })];
  const absorbed: string[] = [];
  for (const [hive, list] of hives) {
    if (hive === winner) continue;
    const tops = [...list].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 2);
    for (const agent of list) {
      if (tops.includes(agent)) {
        for (const id of agent.geneIds ?? []) if (!absorbed.includes(id)) absorbed.push(id);
        continue;
      }
      if (agent.status !== "fired") {
        agent.status = "fired";
        agent.firedReason = "losing hive";
      }
    }
    events.push(evo({ at, generation: gen, island: hive, kind: "rival", agentId: `hive-${hive}`, detail: `lineage fired; absorbed ${absorbed.join(",") || "nothing"}` }));
  }
  const champs = agents.filter((a) => (a.hive ?? 0) === winner && a.caste === "drone");
  for (const id of absorbed) {
    const host = champs[0];
    if (host && !(host.geneIds ?? []).includes(id)) host.geneIds = [...(host.geneIds ?? []), id];
  }
  return { winner, events };
}

export function voteWeights(agents: AgentNode[]): Map<string, number> {
  const weights = new Map<string, number>();
  for (const agent of agents) {
    const credits = agent.credits ?? 0;
    if (credits <= 0) continue;
    for (const id of agent.geneIds ?? []) weights.set(id, (weights.get(id) ?? 0) + credits);
  }
  return weights;
}

export function pickVoted(weights: Map<string, number>, candidates: string[], rng: () => number): string | undefined {
  const bag = candidates.filter((id) => (weights.get(id) ?? 0) > 0);
  const use = bag.length ? bag : candidates;
  if (use.length === 0) return undefined;
  const total = use.reduce((n, id) => n + (weights.get(id) ?? 1), 0);
  let roll = rng() * total;
  for (const id of use) {
    roll -= weights.get(id) ?? 1;
    if (roll <= 0) return id;
  }
  return use[0];
}

export function freshWild(pool: GenePool, rng: () => number): Gene | undefined {
  const wilds = pool.genes.filter((g) => g.pool === "wild");
  if (wilds.length === 0) return undefined;
  return wilds[Math.floor(rng() * wilds.length)];
}
