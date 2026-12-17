export type Mode = "research" | "refs" | "code" | "ideas";
export type SelectionRule = "first-pass" | "rank-all" | "best-of";
export type Caste =
  | "interrogator"
  | "scout"
  | "broodmother"
  | "drone"
  | "warden"
  | "assayer"
  | "hypeman"
  | "scribe"
  | "anti-agent"
  | "coroner";
export type Verdict = "PASS" | "ISSUES" | "BLOCKED";
export type AgentStatus =
  | "pending"
  | "running"
  | "pass"
  | "issues"
  | "blocked"
  | "fired"
  | "dropped"
  | "promoted";

export interface Source {
  url: string;
  claim: string;
  title?: string;
  verified: boolean;
  reason?: string;
}

export interface AgentNode {
  id: string;
  caste: Caste;
  parentId: string | null;
  depth: number;
  generation: number;
  slice: string;
  model: string;
  prompt: string;
  strategyId: string;
  status: AgentStatus;
  verdict?: Verdict;
  score?: number;
  output?: string;
  evidence: string[];
  sources: Source[];
  dropped: { claim: string; reason: string }[];
  rageTier: number;
  respawns: number;
  firedReason?: string;
  promotedTo?: string;
  startedAt?: string;
  finishedAt?: string;
  outputHash?: string;
  previousHash?: string;
  calls: number;
  tokens: number;
  toolEvidence: string[];
  eligibleForPromotion: boolean;
  geneIds?: string[];
  wild?: boolean;
  island?: number;
  hive?: number;
  credits?: number;
  born?: number;
  redeemed?: boolean;
  flaws?: number;
  /** 0–100 from the Reality Checker. Feeds fitness and credits. */
  reality?: number;
  rubricScore?: number;
  /** Cheap for workers. Strong after a win. */
  tier?: "cheap" | "strong";
}

export interface Firing {
  at: string;
  agentId: string;
  slice: string;
  tier: number;
  action: "NUDGE" | "RAGE" | "FIRED" | "RESPAWN";
  reason: string;
}

export interface Promotion {
  at: string;
  fromId: string;
  toId: string;
  slice: string;
  score: number;
  childId?: string;
  reason: string;
}

export interface Gap {
  slice: string;
  generation: number;
  reason: string;
}

export interface Strategy {
  id: string;
  generation: number;
  prompt: string;
  angle: string;
  parentIds: string[];
  score: number;
  /** Verification-only score. Promotion compares this, not the rubric. */
  heldOut: number;
  geneIds?: string[];
  wild?: boolean;
}

export interface HiveMessage {
  from: string;
  to: string;
  kind: "scout" | "brief" | "assayer" | "warden" | "hypeman";
  wire: string;
}

export interface Caps {
  maxAgents: number;
  maxDepth: number;
  maxGenerations: number;
  maxCalls: number;
  maxTokens: number;
  maxUsd: number;
  wallMs: number;
  concurrency: number;
  stallMs: number;
  noLimits: boolean;
}

export interface Spend {
  calls: number;
  tokens: number;
  usd: number;
}

export interface RunEvent {
  at: string;
  message: string;
}

/** Per-generation measurements stored on the run so the ledger can be rebuilt. */
export interface GoalSpec {
  objective: string;
  finishLine: string;
  checks: string[];
  outOfScope: string[];
  assumptions: string[];
  questions: string[];
}

export interface GoalComponent {
  name: string;
  finishLine: string;
}

export interface GenTiming {
  generation: number;
  startMs: number;
  endMs: number;
  calls: number;
  tokens: number;
  assayerScore: number;
  verifiedClaimRate: number;
  timeToFirstVerifiedMs: number | null;
  agentsSpawned: number;
  fired: number;
  promoted: number;
  uniqueGenes: number;
  wildGenesUsed: number;
  wildBreakthroughs: string[];
}

export type EvoKind =
  | "fire"
  | "death"
  | "rebirth"
  | "extinction"
  | "migration"
  | "theft"
  | "starve"
  | "flaw"
  | "psyop"
  | "rival"
  | "scavenge"
  | "dream";

export interface EvoEvent {
  at: string;
  generation: number;
  island: number;
  kind: EvoKind;
  agentId: string;
  detail: string;
}

export const CAUSES = [
  "hallucination",
  "unsupported",
  "glazing",
  "off-task",
  "shallow",
  "timeout",
  "outcompeted",
  "old-age",
  "extinction",
  "starvation",
] as const;
export type Cause = (typeof CAUSES)[number];

export interface Autopsy {
  agentId: string;
  generation: number;
  cause: Cause;
  evidence: string;
  genes: string[];
  improve: string;
  /** Routine deaths stay on the cheap model. */
  routine: boolean;
}

export interface Graft {
  fromId: string;
  text: string;
}

export interface Synthesis {
  baseId: string;
  baseSlice: string;
  score: number;
  rule: SelectionRule;
  grafts: Graft[];
  rejected: { id: string; reason: string }[];
  ranked: { id: string; slice: string; score: number; verdict?: Verdict }[];
  notes: string;
}

export interface RunState {
  version: 1;
  id: string;
  topic: string;
  mode: Mode;
  selection: SelectionRule;
  donePredicate: string;
  shape: string;
  startedAt: string;
  finishedAt?: string;
  status: "running" | "complete" | "partial" | "killed";
  stoppedReason?: string;
  caps: Caps;
  spend: Spend;
  agents: AgentNode[];
  firings: Firing[];
  promotions: Promotion[];
  gaps: Gap[];
  strategies: Strategy[];
  events: RunEvent[];
  evolution: EvoEvent[];
  messages: HiveMessage[];
  remains?: { geneId: string; fitness: number; from: string }[];
  bestByGen?: number[];
  autopsies?: Autopsy[];
  synthesis?: Synthesis;
  runDir: string;
  taskId?: string;
  firstVerifiedAt?: string;
  /** Provider failures, including stderr. Never a silent model swap. */
  providerErrors?: string[];
  timings?: GenTiming[];
  goal?: GoalSpec;
  components?: GoalComponent[];
  goalWire?: string;
  /** Coroner causes the Reality Checker has already seen this run. */
  hitList?: string[];
  earlyKills?: number;
  cacheHits?: number;
  championPath?: string;
}

export interface PlannedNode {
  id: string;
  caste: Caste;
  parentId: string | null;
  depth: number;
  slice: string;
  modelRole: "drone" | "strong" | "warden" | "local";
}

export interface RosterPlan {
  nodes: PlannedNode[];
  requested: number;
  planned: number;
  headroom: number;
  estimates: {
    calls: number;
    usdLow: number;
    usdHigh: number;
    note: string;
  };
}

export const TERMINAL: ReadonlySet<AgentStatus> = new Set([
  "pass",
  "issues",
  "blocked",
  "fired",
  "dropped",
  "promoted",
]);
