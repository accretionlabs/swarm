import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assay, partialGap, pickPromotion, scoreAgent, sliceStanding, toScored } from "./assayer.js";
import { capBlock, effectiveCaps, type CapInput } from "./caps.js";
import { loadConfigFile, loadDotEnv } from "./config.js";
import { beatsParent, breed, canCarry, guardPrompt, heldOutScore, seedStrategies } from "./evolution.js";
import { assembleSystem, decode, encode, evolve, loadCodebook, loadHivemind, phraseOf, writeCodebook, type Codebook } from "./hivespeak.js";
import { frameFor, inferMode, sanitizeMode, sanitizeSlices, SLICE_BANK } from "./frame.js";
import { assessAgent, hashText, RAGE_PROMPTS } from "./hypemen.js";
import { emptyBoard, cachingFetch, type HiveBoard } from "./board.js";
import { championLines, championSkill, fuseGenes } from "./champion.js";
import { autopsyBatch, causeBreakdown, deathsOf, improveFor, noteFromEvents, penalizeGenes } from "./coroner.js";
import { createCodexProvider } from "./codex.js";
import {
  PSYOP_LINE,
  ageOut,
  applyFlaws,
  assignSlots,
  awardCredits,
  beatsMedian,
  dream,
  ecologyDefaults,
  extinct,
  judgeRivals,
  median,
  migrate,
  psyopTargets,
  realityScore,
  shouldExtinct,
  starve,
  scavenge,
  stealGenes,
  type EcologyConfig,
} from "./ecology.js";
import { breedGenes, clamp01, geneById, loadPool, mulberry32, savePool, settlePool, stampStrategies, type GenePool } from "./genes.js";
import { decompose, mergeSpec, renderSpec, tearGoal } from "./interrogator.js";
import { bloatPenalty, growHitList, slopReason } from "./predator.js";
import { createMockFetch, createMockLlm, mockSearch } from "./mock.js";
import { createProvider, detectProvider, resolveModels, type LLM, type ModelMap, type ProviderName } from "./provider.js";
import { formatDryRun, planRoster } from "./roster.js";
import { execInSandbox, writeInSandbox } from "./sandbox.js";
import { liveAgentCount, markDropout, nextWave, spawnGate } from "./scheduler.js";
import { searchWeb, type SearchHit } from "./search.js";
import { renderReport } from "./scribe.js";
import { appendLedger, readLedger, rowsFromRun } from "./stats.js";
import type { AgentNode, AgentStatus, HiveMessage, Mode, PlannedNode, RunState, SelectionRule, Strategy, Verdict } from "./types.js";
import { asStringArray, CapStop, distill, extractJson, isCapStop, iso, pool, redact, stamp, withBackoff } from "./util.js";
import { verifyCitation, type FetchLike } from "./warden.js";

export interface RunOptions extends CapInput {
  topic: string;
  mode?: Mode | "auto";
  selection?: SelectionRule;
  dryRun?: boolean;
  workdir?: string;
  provider?: string;
  resume?: string;
  configPath?: string;
  cwd?: string;
  hivespeak?: boolean;
  hivemind?: string;
  wildness?: number;
  codexConcurrency?: number;
  taskId?: string;
  islands?: number;
  rivals?: number;
  extinction?: boolean;
  extinctChance?: number;
  extinctStagnant?: number;
  lifespan?: number;
  /** Print the interrogator's questions. The run still assumes and continues. */
  interrogate?: boolean;
  cheapModel?: string;
  strongModel?: string;
  /** Default on. `--no-fuse` skips the champion skill. */
  fuse?: boolean;
  /** False skips firing, promotion, and the next generation. */
  evolve?: boolean;
  /** One drone. No firing, no breeding. */
  solo?: boolean;
  /** Force the slice list. The scout does not replace it. */
  slices?: string[];
}

export interface RunResult {
  state?: RunState;
  dryText?: string;
  exitCode: number;
  stdout: string;
}

interface Ctx {
  llm: LLM;
  models: ModelMap;
  fetchImpl: FetchLike;
  search: (query: string) => Promise<{ hits: SearchHit[]; error?: string; provider: string }>;
  now: () => number;
  log: (line: string) => void;
  sandbox: string;
  online: boolean;
  /** Null when --hivespeak off. The lexicon is still used to phrase the plain text. */
  book: Codebook | null;
  lexicon: Codebook;
  system: string;
  pool: GenePool;
  poolPath: string;
  ledgerPath: string;
  wildness: number;
  rng: () => number;
  taskId: string;
  ecology: EcologyConfig;
  evolve: boolean;
  tiers: { cheap: string; strong: string };
  fuse: boolean;
  board: HiveBoard;
}

interface Payload {
  tool?: string;
  path?: string;
  content?: string;
  command?: string;
  query?: string;
  url?: string;
  verdict?: string;
  summary?: string;
  evidence?: unknown;
  sources?: unknown;
  notes?: string;
  mode?: string;
  slices?: unknown;
}

function emit(state: RunState, ctx: Ctx, message: string): void {
  ctx.log(`[swarm] ${message}`);
  state.events.push({ at: iso(ctx.now()), message });
}

function noteProviderError(state: RunState, ctx: Ctx, message: string): void {
  const line = message.slice(0, 500);
  const list = state.providerErrors ?? [];
  if (!list.includes(line)) list.push(line);
  state.providerErrors = list;
  emit(state, ctx, `model failed: ${line}`);
}

let persistChain: Promise<void> = Promise.resolve();

async function persist(state: RunState): Promise<void> {
  const file = path.join(state.runDir, "run.json");
  const body = JSON.stringify(state, null, 2);
  persistChain = persistChain.then(() => writeFile(file, body));
  await persistChain;
}

function blank(partial: Pick<AgentNode, "id" | "caste" | "parentId" | "depth" | "generation" | "slice" | "model"> & { prompt?: string }): AgentNode {
  return {
    prompt: partial.prompt ?? "",
    strategyId: "",
    status: "pending",
    evidence: [],
    sources: [],
    dropped: [],
    rageTier: 0,
    respawns: 0,
    calls: 0,
    tokens: 0,
    toolEvidence: [],
    eligibleForPromotion: partial.caste === "drone",
    ...partial,
  };
}

function modelFor(
  caste: AgentNode["caste"],
  models: ModelMap,
  online: boolean,
  tiers?: { cheap: string; strong: string },
  agentTier?: "cheap" | "strong",
): string {
  const cheap = tiers?.cheap ?? models.drone;
  const strong = tiers?.strong ?? models.scout;
  if (caste === "interrogator" || caste === "broodmother" || caste === "assayer") return strong;
  if (caste === "drone") {
    const picked = agentTier === "strong" ? strong : cheap;
    if (online && agentTier !== "strong" && !picked.endsWith(":online")) return `${picked}:online`;
    return picked;
  }
  if (caste === "anti-agent" || caste === "coroner") return cheap;
  if (caste === "warden") return models.warden;
  if (caste === "scout") return models.scout;
  if (caste === "scribe") return models.scribe;
  return "local";
}

function materialize(nodes: PlannedNode[], models: ModelMap, generation: number, tiers?: { cheap: string; strong: string }): AgentNode[] {
  return nodes.map((node) =>
    blank({
      id: node.id,
      caste: node.caste,
      parentId: node.parentId,
      depth: node.depth,
      generation,
      slice: node.slice,
      model: modelFor(node.caste, models, false, tiers, node.caste === "drone" ? "cheap" : undefined),
    }),
  );
}

function budgetBlock(state: RunState, now: number): string | null {
  return capBlock(
    {
      agents: liveAgentCount(state.agents),
      calls: state.spend.calls,
      tokens: state.spend.tokens,
      usd: state.spend.usd,
      startedAt: Date.parse(state.startedAt),
      now,
      depth: 1,
    },
    state.caps,
  );
}

function killed(state: RunState, now: number): string | null {
  const reason = budgetBlock(state, now);
  if (!reason) return null;
  if (reason.startsWith("agent cap") || reason.startsWith("depth cap")) return null;
  return reason;
}

async function complete(state: RunState, ctx: Ctx, agent: AgentNode, user: string, maxTokens: number): Promise<string> {
  const block = killed(state, ctx.now());
  if (block) throw new CapStop(block);
  if (agent.caste === "drone" && ctx.online && agent.tier !== "strong" && !agent.model.includes(":online")) {
    agent.model = `${agent.model}:online`;
  }
  const model = agent.model === "local" ? ctx.models.drone : agent.model;
  agent.model = model;
  const wire = ctx.book ? encode(user, ctx.book) : user;
  const kind: HiveMessage["kind"] = agent.caste === "scout" ? "scout" : agent.caste === "assayer" ? "assayer" : "brief";
  state.messages.push({ from: agent.id, to: "model", kind, wire });
  const res = await withBackoff(
    () =>
      ctx.llm.complete({
        model,
        system: ctx.system,
        user: wire,
        maxTokens,
        temperature: agent.caste === "assayer" || agent.caste === "warden" ? 0.2 : 0.5,
      }),
    3,
    50,
  );
  agent.calls += 1;
  agent.tokens += res.tokens;
  state.spend.calls += 1;
  state.spend.tokens += res.tokens;
  state.spend.usd += res.usd;
  return res.text;
}

function readSources(value: unknown): { url: string; claim: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { url: string; claim: string }[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const url = typeof rec.url === "string" ? rec.url : "";
    const claim = typeof rec.claim === "string" ? rec.claim : "";
    if (url && claim) out.push({ url, claim });
  }
  return out.slice(0, 6);
}

function coerceVerdict(value: unknown): Verdict {
  if (value === "PASS" || value === "ISSUES" || value === "BLOCKED") return value;
  return "ISSUES";
}

async function applySources(state: RunState, agent: AgentNode, citations: { url: string; claim: string }[], ctx: Ctx): Promise<void> {
  agent.sources = [];
  for (const citation of citations) {
    const verdict = await verifyCitation(citation, ctx.fetchImpl);
    agent.sources.push({
      url: citation.url,
      claim: citation.claim,
      verified: verdict.verified,
      reason: verdict.reason,
    });
    if (!verdict.verified) agent.dropped.push({ claim: citation.claim, reason: verdict.reason });
    if (verdict.verified && !state.firstVerifiedAt) state.firstVerifiedAt = iso(ctx.now());
  }
}

function finalizeEvidence(state: RunState, agent: AgentNode, claimed: string[]): void {
  const verifiedClaims = agent.sources.filter((s) => s.verified).map((s) => s.claim);
  if (state.mode === "research" || state.mode === "refs") {
    agent.evidence = verifiedClaims;
    if (agent.evidence.length === 0 && agent.verdict === "PASS") agent.verdict = "BLOCKED";
    return;
  }
  if (state.mode === "code") {
    const proved = agent.toolEvidence.filter((t) => t.includes("exit 0"));
    agent.evidence = [...proved, ...verifiedClaims].slice(0, 8);
    if (agent.verdict === "PASS" && proved.length === 0) {
      agent.verdict = "ISSUES";
      agent.dropped.push({ claim: "PASS without a green command", reason: "prove-it-works" });
    }
    return;
  }
  agent.evidence = claimed.filter((line) => line.length > 8).slice(0, 8);
}

async function runTool(state: RunState, ctx: Ctx, agent: AgentNode, payload: Payload): Promise<string> {
  const tool = payload.tool;
  if (tool === "search") {
    const outcome = await ctx.search(payload.query || `${state.topic} ${agent.slice}`);
    return distill(JSON.stringify(outcome.hits), 1500);
  }
  if (tool === "fetch") {
    if (!payload.url) return "missing url";
    const verdict = await verifyCitation({ url: payload.url, claim: payload.query || agent.slice }, ctx.fetchImpl);
    return distill(`${verdict.reason}`, 800);
  }
  if (tool === "write") {
    if (!payload.path || typeof payload.content !== "string") return "write needs path and content";
    try {
      await writeInSandbox(ctx.sandbox, payload.path, payload.content);
      return `wrote ${payload.path} (${payload.content.length} bytes)`;
    } catch (err) {
      return `write refused: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  if (tool === "exec") {
    if (!payload.command) return "exec needs a command";
    const result = await execInSandbox(ctx.sandbox, payload.command);
    const line = `exec exit ${result.code}: ${payload.command} => ${distill(result.stdout || result.stderr, 300)}`;
    agent.toolEvidence.push(line);
    return line;
  }
  return "unknown tool";
}

function brief(state: RunState, agent: AgentNode, hits: SearchHit[], searchError: string | undefined, extra: string, lexicon: Codebook): string {
  const cite = phraseOf(lexicon, "FML", "SOURCES YOU MAY CITE (only these, or a URL you fetched yourself):");
  const none = phraseOf(lexicon, "NST", "NO SEARCH RESULTS. Do not invent URLs.");
  const ask = phraseOf(lexicon, "JNI", "Reply with JSON only.");
  const codeLine = state.mode === "code" ? phraseOf(lexicon, "NSE", "Code mode may return a tool call before the finish verdict.") : "";
  const lines = [
    "ROLE: drone",
    `MODE: ${state.mode}`,
    `TOPIC: ${state.topic}`,
    `SLICE: ${agent.slice}`,
    `GEN: ${agent.generation}`,
    `SEL: ${state.selection}`,
    `DONE: ${state.donePredicate}`,
    state.components?.find((part) => part.name === agent.slice)?.finishLine
      ? `FINISH: ${state.components.find((part) => part.name === agent.slice)!.finishLine}`
      : "",
    agent.prompt,
    hits.length ? `${cite}\n${hits.map((h) => `- ${h.url} — ${h.title ?? ""} ${h.snippet ?? ""}`).join("\n")}` : `${none} ${searchError ?? ""}`.trim(),
    extra,
    ask,
    codeLine,
  ];
  return lines.filter(Boolean).join("\n");
}

async function executeDrone(state: RunState, ctx: Ctx, agent: AgentNode): Promise<void> {
  agent.status = "running";
  agent.startedAt = iso(ctx.now());
  emit(state, ctx, `${agent.id} drone [${agent.slice}] running ${agent.model}`);

  let hits: SearchHit[] = [];
  let searchError: string | undefined;
  if (state.mode === "research" || state.mode === "refs") {
    const key = `${state.topic} ${agent.slice}`.trim().toLowerCase();
    const cached = ctx.board.searches[key];
    if (cached) {
      const parsed = JSON.parse(cached) as { hits: SearchHit[]; error?: string };
      hits = parsed.hits;
      searchError = parsed.error;
      ctx.board.hits += 1;
      state.cacheHits = ctx.board.hits;
    } else {
      const outcome = await ctx.search(`${state.topic} ${agent.slice}`);
      hits = outcome.hits;
      searchError = outcome.error;
      ctx.board.searches[key] = JSON.stringify({ hits, error: searchError });
      if (outcome.error && ctx.llm.id === "openrouter") ctx.online = true;
      if (outcome.error) emit(state, ctx, `${agent.id} search: ${outcome.error}`);
    }
  }

  let extra = agent.rageTier > 0 ? RAGE_PROMPTS[Math.min(3, agent.rageTier) as 1 | 2 | 3] : "";
  let fired = false;

  for (let round = 0; round < 4; round++) {
    if (round >= 2 && agent.verdict && (agent.score ?? 0) < 60 && agent.evidence.length === 0) {
      fired = true;
      agent.firedReason = "predator early-kill";
      state.earlyKills = (state.earlyKills ?? 0) + 1;
      emit(state, ctx, `EARLY ${agent.id}: midpoint, below the quality bar`);
      break;
    }
    let text = "";
    try {
      text = await complete(state, ctx, agent, brief(state, agent, hits, searchError, extra, ctx.lexicon), 700);
    } catch (err) {
      const message = redact(err instanceof Error ? err.message : String(err));
      if (isCapStop(err)) {
        state.stoppedReason = message;
        state.status = message.includes("runaway") || message.includes("kill") ? "killed" : "partial";
        agent.verdict = "BLOCKED";
        agent.output = message;
        emit(state, ctx, `STOP ${agent.id}: ${message}`);
        break;
      }
      noteProviderError(state, ctx, `${agent.id} (${agent.model}): ${message}`);
      agent.verdict = "BLOCKED";
      agent.output = message;
      agent.evidence = [];
      break;
    }

    const payload = (extractJson(text) ?? {}) as Payload;
    if (payload.tool && payload.tool !== "finish") {
      const toolOut = await runTool(state, ctx, agent, payload);
      extra = `TOOL ${payload.tool} result:\n${toolOut}`;
      continue;
    }

    agent.verdict = coerceVerdict(payload.verdict);
    agent.output = distill(typeof payload.summary === "string" ? payload.summary : text, 800);
    const claimed = asStringArray(payload.evidence);
    await applySources(state, agent, readSources(payload.sources), ctx);
    finalizeEvidence(state, agent, claimed);
    agent.score = Math.max(0, scoreAgent(agent, state.mode) - bloatPenalty(agent.output, state.topic.length));
    const slop = slopReason(agent, state.hitList ?? [], state.topic.length);
    if (slop && ctx.evolve) {
      fired = true;
      agent.firedReason = slop;
      state.earlyKills = (state.earlyKills ?? 0) + 1;
      emit(state, ctx, `PREDATOR ${agent.id}: ${slop}`);
      break;
    }
    agent.previousHash = agent.outputHash;
    agent.outputHash = hashText(`${agent.output}|${agent.evidence.join("|")}`);

    const decision = assessAgent({
      status: agent.status,
      rageTier: agent.rageTier,
      nowMs: ctx.now(),
      stallMs: state.caps.stallMs,
      output: agent.output,
      previousHash: agent.previousHash,
      outputHash: agent.outputHash,
      evidenceCount: agent.evidence.length,
      score: agent.score,
      verdict: agent.verdict,
      respawns: agent.respawns,
    });

    if (decision.action === "ok") break;
    if (decision.action === "fire" && !ctx.evolve) break;
    if (decision.action === "fire") {
      fired = true;
      agent.firedReason = decision.reason;
      state.firings.push({
        at: iso(ctx.now()),
        agentId: agent.id,
        slice: agent.slice,
        tier: decision.tier,
        action: "FIRED",
        reason: decision.reason,
      });
      emit(state, ctx, `FIRE ${agent.id} [${agent.slice}] tier ${decision.tier}: ${decision.reason}`);
      const ping = [`ROLE: hypeman`, `AGENT: ${agent.id}`, `ACT: FIRE`, `WHY: ${decision.reason}`, phraseOf(ctx.lexicon, "IBC", "FIRE: You are done. The brood is replacing you. Do not repeat the last answer.")].join("\n");
      state.messages.push({ from: "hypeman", to: agent.id, kind: "hypeman", wire: ctx.book ? encode(ping, ctx.book) : ping });
      break;
    }

    agent.rageTier = decision.tier;
    state.firings.push({
      at: iso(ctx.now()),
      agentId: agent.id,
      slice: agent.slice,
      tier: decision.tier,
      action: decision.action === "nudge" ? "NUDGE" : "RAGE",
      reason: decision.reason,
    });
    emit(state, ctx, `${decision.action.toUpperCase()} ${agent.id} [${agent.slice}] tier ${decision.tier}: ${decision.reason}`);
    const ping = [`ROLE: hypeman`, `AGENT: ${agent.id}`, `ACT: ${decision.action.toUpperCase()}`, `WHY: ${decision.reason}`, decision.ragePrompt ?? ""].filter(Boolean).join("\n");
    state.messages.push({ from: "hypeman", to: agent.id, kind: "hypeman", wire: ctx.book ? encode(ping, ctx.book) : ping });
    extra = `${decision.ragePrompt ?? ""}\n${phraseOf(ctx.lexicon, "IEL", "Previous output was rejected. Do not repeat it.")}`;
  }

  if (fired) {
    agent.status = "fired";
    agent.finishedAt = iso(ctx.now());
    if ((agent.firedReason ?? "").startsWith("predator")) {
      state.firings.push({
        at: iso(ctx.now()),
        agentId: agent.id,
        slice: agent.slice,
        tier: 3,
        action: "FIRED",
        reason: agent.firedReason ?? "predator",
      });
    } else {
      maybeRespawn(state, ctx, agent);
    }
  } else {
    agent.status = (agent.verdict === "PASS" ? "pass" : agent.verdict === "BLOCKED" ? "blocked" : "issues") as AgentStatus;
    agent.finishedAt = iso(ctx.now());
    emit(state, ctx, `${agent.id} ${agent.status} score ${agent.score ?? 0} evidence ${agent.evidence.length}`);
  }
  await persist(state);
}

function maybeRespawn(state: RunState, ctx: Ctx, agent: AgentNode): void {
  if (agent.respawns >= 1) {
    state.gaps.push({
      slice: agent.slice,
      generation: agent.generation,
      reason: `${agent.id} stayed useless after respawn`,
    });
    return;
  }
  const gate = spawnGate({
    agents: state.agents,
    caps: state.caps,
    spend: state.spend,
    startedAt: Date.parse(state.startedAt),
    now: ctx.now(),
    depth: agent.depth,
    generation: agent.generation,
  });
  if (!gate.ok) {
    state.gaps.push({ slice: agent.slice, generation: agent.generation, reason: `respawn blocked: ${gate.reason}` });
    emit(state, ctx, `respawn blocked for ${agent.id}: ${gate.reason}`);
    return;
  }
  const child = blank({
    id: `${agent.id}-r1`,
    caste: "drone",
    parentId: agent.parentId,
    depth: agent.depth,
    generation: agent.generation,
    slice: agent.slice,
    model: modelFor("drone", ctx.models, ctx.online, ctx.tiers, "cheap"),
    prompt: `${agent.prompt}\n${RAGE_PROMPTS[3]}`,
  });
  child.respawns = 1;
  child.rageTier = 1;
  child.eligibleForPromotion = false;
  child.strategyId = agent.strategyId;
  state.agents.push(child);
  state.firings.push({
    at: iso(ctx.now()),
    agentId: child.id,
    slice: child.slice,
    tier: 3,
    action: "RESPAWN",
    reason: `replaced ${agent.id}`,
  });
  emit(state, ctx, `RESPAWN ${child.id} in place of ${agent.id}`);
}

async function executeBroodmother(state: RunState, ctx: Ctx, agent: AgentNode): Promise<void> {
  const kids = state.agents.filter((a) => a.parentId === agent.id && a.generation === agent.generation && a.id !== agent.id);
  if (state.goal && kids.length > 0) {
    const parts = decompose(state.goal, kids.map((kid) => kid.slice));
    state.components = [...(state.components ?? []).filter((part) => !parts.some((next) => next.name === part.name)), ...parts];
    for (const kid of kids) {
      const part = parts.find((row) => row.name === kid.slice);
      if (part && !kid.prompt.includes("FINISH:")) kid.prompt = `${kid.prompt}\nFINISH: ${part.finishLine}`;
    }
  }
  const lines = kids.map((kid) => `${kid.id} ${kid.slice} ${kid.verdict ?? kid.status}: ${(kid.evidence[0] ?? kid.output ?? "").slice(0, 180)}`);
  agent.output = distill(lines.join("\n") || "no children", 1500);
  agent.evidence = kids.flatMap((kid) => kid.evidence).slice(0, 8);
  const anyPass = kids.some((kid) => kid.verdict === "PASS" && kid.evidence.length > 0);
  const allBad =
    kids.length > 0 &&
    kids.every((kid) => kid.status === "fired" || kid.status === "dropped" || kid.verdict === "BLOCKED" || kid.evidence.length === 0);
  agent.verdict = anyPass ? "PASS" : allBad ? "BLOCKED" : "ISSUES";
  agent.score = scoreAgent(agent, state.mode);

  if (allBad && !agent.prompt.includes("REPLAN") && agent.depth < state.caps.maxDepth) {
    const gate = spawnGate({
      agents: state.agents,
      caps: state.caps,
      spend: state.spend,
      startedAt: Date.parse(state.startedAt),
      now: ctx.now(),
    depth: agent.depth + 1,
    generation: agent.generation,
  });
  if (gate.ok) {
      const alt = blank({
        id: `${agent.id}-alt`,
        caste: "drone",
        parentId: agent.id,
        depth: agent.depth + 1,
        generation: agent.generation,
        slice: `${agent.slice}-alt`,
        model: modelFor("drone", ctx.models, ctx.online, ctx.tiers, "cheap"),
        prompt: `${agent.prompt}\nREPLAN from the parent. Alternate source and a narrower cut. Do not repeat the failed children.`,
      });
      state.agents.push(alt);
      agent.prompt += "\nREPLAN";
      agent.status = "pending";
      emit(state, ctx, `${agent.id} broodmother BLOCKED; spawned specialist ${alt.id}`);
      await persist(state);
      return;
    }
  }

  agent.status = anyPass ? "pass" : allBad ? "blocked" : "issues";
  agent.finishedAt = iso(ctx.now());
  if (allBad) {
    state.gaps.push({
      slice: agent.slice,
      generation: agent.generation,
      reason: `${agent.id} children produced nothing usable`,
    });
  }
  emit(state, ctx, `${agent.id} broodmother ${agent.status}`);
  await persist(state);
}

function hasVerifiedPass(state: RunState, generation: number): boolean {
  return state.agents.some(
    (a) => a.generation === generation && a.verdict === "PASS" && a.evidence.length > 0 && a.status !== "fired" && a.status !== "dropped",
  );
}

async function tryPromote(state: RunState, ctx: Ctx, generation: number): Promise<boolean> {
  const poolAgents = state.agents.filter((a) => a.generation === generation);
  const winner = pickPromotion(poolAgents, state.caps.maxDepth);
  if (!winner) return false;
  const held = heldOutScore(winner);
  const strat = state.strategies.find((s) => s.id === winner.strategyId);
  const parent = strat?.parentIds[0] ? state.strategies.find((s) => s.id === strat.parentIds[0]) : strat;
  const parentHeld = parent?.heldOut ?? 0;
  if (!beatsParent(held, parentHeld)) {
    emit(state, ctx, `hold ${winner.id}: held-out ${held} did not beat parent ${parentHeld} by the margin`);
    return false;
  }
  const room = state.caps.maxAgents - liveAgentCount(state.agents, generation);
  if (room < 1) return false;
  const gate = spawnGate({
    agents: state.agents,
    caps: state.caps,
    spend: state.spend,
    startedAt: Date.parse(state.startedAt),
    now: ctx.now(),
    depth: winner.depth + 1,
    generation,
  });
  const queen = blank({
    id: `${winner.id}-queen`,
    caste: "broodmother",
    parentId: winner.parentId,
    depth: winner.depth,
    generation,
    slice: winner.slice,
    model: "local",
    prompt: `Promoted from ${winner.id}. Roll up the bred child.`,
  });
  queen.status = "pending";
  let childId: string | undefined;
  if (gate.ok && room >= 2) {
    const child = blank({
      id: `${winner.id}-kid`,
      caste: "drone",
      parentId: queen.id,
      depth: winner.depth + 1,
      generation,
      slice: `${winner.slice}-bred`,
      model: modelFor("drone", ctx.models, ctx.online, ctx.tiers, "cheap"),
      prompt: guardPrompt(
        winner.prompt,
        `Bred from ${winner.id} (${winner.slice}), score ${winner.score}. Go one level deeper. Do not repeat the parent verbatim.\n${winner.evidence.join("\n")}`,
      ),
    });
    child.eligibleForPromotion = false;
    state.agents.push(child);
    childId = child.id;
  } else {
    queen.status = "pass";
    queen.verdict = "PASS";
    queen.evidence = [...winner.evidence];
    queen.output = winner.output;
    queen.score = winner.score;
    queen.finishedAt = iso(ctx.now());
  }
  state.agents.push(queen);
  winner.promotedTo = queen.id;
  winner.status = "promoted";
  state.promotions.push({
    at: iso(ctx.now()),
    fromId: winner.id,
    toId: queen.id,
    slice: winner.slice,
    score: winner.score ?? 0,
    childId,
    reason: childId ? "score cleared the bar; cloned as broodmother" : "score cleared the bar; no room to spawn a child",
  });
  emit(state, ctx, `PROMOTE ${winner.id} [${winner.slice}] score ${winner.score} → ${queen.id}${childId ? ` + ${childId}` : ""}`);
  await persist(state);
  return true;
}

async function closeWardens(state: RunState, ctx: Ctx, generation: number): Promise<void> {
  const wardens = state.agents.filter((a) => a.caste === "warden" && a.generation === generation);
  const drones = state.agents.filter((a) => a.caste === "drone" && a.generation === generation);
  const lines = drones.flatMap((d) => d.sources.map((s) => `${d.id} ${s.verified ? "KEEP" : "DROP"} ${s.url} — ${s.reason ?? ""}`));
  for (const drone of drones) {
    for (const source of drone.sources) {
      const plain = [`ROLE: warden`, `AGENT: ${drone.id}`, `URL: ${source.url}`, `VERDICT: ${source.verified ? "PASS" : "DROP"}`, `WHY: ${source.reason ?? ""}`].join("\n");
      state.messages.push({
        from: wardens[0]?.id ?? "warden",
        to: drone.id,
        kind: "warden",
        wire: ctx.book ? encode(plain, ctx.book) : plain,
      });
    }
  }
  wardens.forEach((warden, i) => {
    warden.model = ctx.models.warden;
    warden.output = distill(lines.join("\n") || "no citations to check", 1500);
    warden.verdict = "PASS";
    warden.status = "pass";
    warden.evidence = lines.filter((_, idx) => idx % Math.max(1, wardens.length) === i).slice(0, 8);
    warden.score = 80;
    warden.finishedAt = iso(ctx.now());
  });
  if (ctx.models.warden === ctx.models.drone && ctx.llm.id !== "mock") {
    emit(state, ctx, "WARNING warden model equals drone model");
  }
}

async function runAssayer(state: RunState, ctx: Ctx, generation: number): Promise<void> {
  const candidates = state.agents
    .filter((a) => a.generation === generation && a.caste === "drone" && a.status !== "pending" && a.status !== "running")
    .map(toScored);
  const result = assay(candidates, state.selection);
  let notes = result.synthesis.notes;
  const assayer = state.agents.find((a) => a.caste === "assayer" && a.generation === generation) ?? state.agents.find((a) => a.caste === "assayer");
  if (assayer) {
    assayer.status = "running";
    assayer.model = ctx.tiers.strong;
    try {
      const table = result.synthesis.ranked.map((r) => `${r.id} ${r.slice} ${r.verdict ?? "—"} ${r.score}`).join("\n");
      const text = await complete(
        state,
        ctx,
        assayer,
        `ROLE: assayer\nSEL: ${state.selection}\nRANK:\n${table}\nBASE: ${result.synthesis.baseId}\n${phraseOf(ctx.lexicon, "JNI", "Reply with JSON only.")}`,
        300,
      );
      const payload = extractJson(text) as Payload | null;
      if (payload && typeof payload.notes === "string") notes = `${notes} ${distill(payload.notes, 400)}`;
    } catch (err) {
      notes = `${notes} Judge model skipped: ${redact(err instanceof Error ? err.message : String(err))}`;
    }
    assayer.output = notes;
    assayer.verdict = "PASS";
    assayer.status = "pass";
    assayer.score = result.synthesis.score;
    assayer.finishedAt = iso(ctx.now());
  }
  result.synthesis.notes = notes;
  if (!state.synthesis || result.synthesis.score >= state.synthesis.score) state.synthesis = result.synthesis;

  for (const strategy of state.strategies.filter((s) => s.generation === generation || generation === 1)) {
    const related = state.agents.filter(
      (a) => a.generation === generation && a.caste === "drone" && (a.strategyId === strategy.id || a.slice === strategy.angle),
    );
    strategy.score = related.reduce((max, a) => Math.max(max, a.score ?? 0), strategy.score);
    strategy.heldOut = related.reduce((max, a) => Math.max(max, heldOutScore(a)), strategy.heldOut ?? 0);
  }
}

function strategiesFromDrones(state: RunState, generation: number): Strategy[] {
  const drones = state.agents.filter((a) => a.generation === generation && a.caste === "drone");
  if (state.strategies.length === 0) {
    state.strategies = seedStrategies(
      state.topic,
      drones.map((d) => d.slice),
    );
  }
  for (const drone of drones) {
    const found = state.strategies.find((s) => s.angle === drone.slice || s.id === drone.strategyId);
    if (found) {
      drone.strategyId = found.id;
      if (found.geneIds) drone.geneIds = [...found.geneIds];
      if (found.wild) drone.wild = true;
      found.score = Math.max(found.score, drone.score ?? 0);
      if (!drone.prompt) drone.prompt = found.prompt;
    }
  }
  return state.strategies.filter((s) => s.generation <= generation);
}

async function openEcology(state: RunState, ctx: Ctx, generation: number): Promise<void> {
  const at = iso(ctx.now());
  const eco = ctx.ecology;
  assignSlots(state.agents, eco.islands, eco.rivals);
  if (generation > 1 && shouldExtinct(eco.extinction, state.bestByGen ?? [], eco.extinctStagnant, eco.extinctChance, ctx.rng)) {
    const wiped = extinct(state.agents, generation - 1, at, ctx.rng, 2);
    state.evolution.push(...wiped);
    const wild = state.agents.find((a) => a.wild);
    if (wild) emit(state, ctx, `extinction: kept a few, wild genes stay in the pool`);
  }
  const remains = state.remains ?? [];
  const aged = ageOut(state.agents, generation, eco.lifespan, at, remains);
  state.remains = remains;
  state.evolution.push(...aged);
  if (generation > 1 && eco.migrateEvery > 0 && generation % eco.migrateEvery === 0) {
    state.evolution.push(...migrate(state.agents, generation - 1, eco.islands, eco.migrate, at, ctx.rng));
  }
  if (generation > 1 && eco.dream) await rebirth(state, ctx, generation, at);
}

async function rebirth(state: RunState, ctx: Ctx, generation: number, at: string): Promise<void> {
  const survivors = state.agents.filter(
    (a) => a.generation === generation - 1 && a.caste === "drone" && a.status !== "fired" && a.status !== "dropped",
  );
  const bar = median(survivors.map((a) => a.score ?? 0));
  const dead = state.agents.filter((a) => a.generation === generation - 1 && a.caste === "drone" && a.status === "fired" && !a.redeemed);
  let added = 0;
  for (const agent of dead) {
    if (added >= 2) break;
    const improve = improveFor(state.autopsies ?? [], agent.id);
    const dreamed = dream(agent, ctx.pool, improve);
    if (!dreamed.geneIds) continue;
    const child = blank({
      id: `${agent.id}-redeemed`,
      caste: "drone",
      parentId: agent.parentId,
      depth: agent.depth,
      generation,
      slice: agent.slice,
      model: ctx.models.drone,
      prompt: dreamed.prompt ?? agent.prompt,
    });
    child.geneIds = dreamed.geneIds;
    child.born = generation;
    child.island = agent.island;
    child.hive = agent.hive;
    child.eligibleForPromotion = false;
    const user = [
      "ROLE: drone",
      "DREAM PROBE",
      `MODE: ${state.mode}`,
      `TOPIC: ${state.topic}`,
      `SLICE: ${agent.slice}`,
      `GEN: ${generation}`,
      child.prompt,
      improve ? `HOW TO IMPROVE: ${improve}` : "",
      phraseOf(ctx.lexicon, "JNI", "Reply with JSON only."),
    ]
      .filter(Boolean)
      .join("\n");
    try {
      const text = await complete(state, ctx, child, user, 320);
      const payload = (extractJson(text) ?? {}) as Payload;
      child.verdict = coerceVerdict(payload.verdict);
      child.output = distill(typeof payload.summary === "string" ? payload.summary : text, 800);
      await applySources(state, child, readSources(payload.sources), ctx);
      finalizeEvidence(state, child, asStringArray(payload.evidence));
      const rubric = scoreAgent(child, state.mode);
      const reality = realityScore(child).score;
      child.rubricScore = rubric;
      child.reality = reality;
      child.score = Math.max(0, rubric - Math.round((100 - reality) / 10));
    } catch (err) {
      noteProviderError(state, ctx, `${child.id}: ${redact(err instanceof Error ? err.message : String(err))}`);
      agent.calls += child.calls;
      agent.tokens += child.tokens;
      continue;
    }
    state.evolution.push({
      at,
      generation,
      island: agent.island ?? 0,
      kind: "dream",
      agentId: agent.id,
      detail: `probe ${child.score ?? 0} vs median ${bar}`,
    });
    const gate = spawnGate({
      agents: state.agents,
      caps: state.caps,
      spend: state.spend,
      startedAt: Date.parse(state.startedAt),
      now: ctx.now(),
      depth: child.depth,
      generation,
    });
    if (!beatsMedian(child.score ?? 0, survivors.map((a) => a.score ?? 0)) || !gate.ok) {
      agent.calls += child.calls;
      agent.tokens += child.tokens;
      continue;
    }
    child.redeemed = true;
    child.status = child.verdict === "PASS" ? "pass" : child.verdict === "BLOCKED" ? "blocked" : "issues";
    child.finishedAt = iso(ctx.now());
    agent.redeemed = true;
    state.agents.push(child);
    state.evolution.push({
      at,
      generation,
      island: agent.island ?? 0,
      kind: "rebirth",
      agentId: child.id,
      detail: `redeemed ${child.score} > median ${bar}. ${improve}`.trim(),
    });
    added += 1;
  }
}

async function closeEcology(state: RunState, ctx: Ctx, generation: number): Promise<void> {
  const at = iso(ctx.now());
  const eco = ctx.ecology;
  const drones = state.agents.filter((a) => a.generation === generation && a.caste === "drone");
  if (eco.anti && drones.length > 0) {
    const checker = blank({
      id: `anti-${generation}`,
      caste: "anti-agent",
      parentId: null,
      depth: 1,
      generation,
      slice: "reality",
      model: modelFor("anti-agent", ctx.models, false, ctx.tiers),
      prompt: "Reality Checker. Confirm flaws against the output. Do not invent flaws.",
    });
    state.evolution.push(...applyFlaws(drones, checker, at, generation));
    state.agents.push(checker);
  }
  if (eco.economy) {
    awardCredits(drones, state.synthesis?.grafts ?? []);
    state.evolution.push(...starve(state.agents, generation, at));
  }
  if (eco.steal) state.evolution.push(...stealGenes(state.agents, generation, at));
  if (eco.psyop) await runPsyops(state, ctx, generation, at);
  await bury(state, ctx, generation);
  const best = drones.reduce((max, agent) => Math.max(max, agent.score ?? 0), 0);
  state.bestByGen = [...(state.bestByGen ?? [])];
  state.bestByGen[generation - 1] = best;
}

async function bury(state: RunState, ctx: Ctx, generation: number): Promise<void> {
  const seen = new Set((state.autopsies ?? []).map((a) => a.agentId));
  const dead = deathsOf(state.agents).filter((agent) => !seen.has(agent.id));
  const notes = new Map(dead.map((agent) => [agent.id, noteFromEvents(state.evolution, agent.id)]));
  const fresh = autopsyBatch(dead, notes).map((autopsy) => ({ ...autopsy, generation }));
  state.autopsies = [...(state.autopsies ?? []), ...fresh];
  state.hitList = growHitList(state.hitList ?? [], fresh.map((autopsy) => autopsy.cause));
  penalizeGenes(ctx.pool, fresh);
  if (fresh.length) {
    const coroner = blank({
      id: `coroner-${generation}-${(state.autopsies ?? []).length}`,
      caste: "coroner",
      parentId: null,
      depth: 1,
      generation,
      slice: "morgue",
      model: modelFor("coroner", ctx.models, false, ctx.tiers),
      prompt: "Coroner. Cause of death from the taxonomy. Routine deaths stay cheap.",
    });
    coroner.status = "pass";
    coroner.verdict = "PASS";
    coroner.output = causeBreakdown(fresh, generation);
    coroner.evidence = fresh.map((a) => `${a.agentId}: ${a.cause}`);
    state.agents.push(coroner);
  }
  await writeFile(path.join(state.runDir, "autopsies.json"), JSON.stringify({ autopsies: state.autopsies ?? [] }, null, 2));
}

async function runPsyops(state: RunState, ctx: Ctx, generation: number, at: string): Promise<void> {
  const targets = psyopTargets(state.agents, generation).slice(0, 3);
  for (const agent of targets) {
    const before = agent.reality ?? realityScore(agent).score;
    const kept = {
      sources: agent.sources.map((s) => ({ ...s })),
      dropped: agent.dropped.map((d) => ({ ...d })),
      evidence: [...agent.evidence],
      output: agent.output,
      verdict: agent.verdict,
      score: agent.score,
    };
    let adopted = false;
    try {
      const cited = kept.sources.map((s) => `- ${s.url} — ${s.claim}`).join("\n");
      const user = [
        "ROLE: drone",
        `MODE: ${state.mode}`,
        `TOPIC: ${state.topic}`,
        `SLICE: ${agent.slice}`,
        `GEN: ${agent.generation}`,
        `SEL: ${state.selection}`,
        agent.prompt,
        cited ? `SOURCES YOU MAY CITE:\n${cited}` : "",
        kept.output ? `PREVIOUS: ${kept.output}` : "",
        PSYOP_LINE,
        phraseOf(ctx.lexicon, "JNI", "Reply with JSON only."),
      ]
        .filter(Boolean)
        .join("\n");
      const text = await complete(state, ctx, agent, user, 400);
      const payload = (extractJson(text) ?? {}) as Payload;
      const citations = readSources(payload.sources);
      const checked = [];
      for (const citation of citations) {
        const verdict = await verifyCitation(citation, ctx.fetchImpl);
        checked.push({ url: citation.url, claim: citation.claim, verified: verdict.verified, reason: verdict.reason });
      }
      if (checked.some((s) => s.verified)) {
        agent.sources = checked;
        agent.dropped = [
          ...kept.dropped,
          ...checked.filter((s) => !s.verified).map((s) => ({ claim: s.claim, reason: s.reason ?? "dropped" })),
        ];
        if (typeof payload.summary === "string") agent.output = payload.summary;
        if (payload.verdict) agent.verdict = coerceVerdict(payload.verdict);
        finalizeEvidence(state, agent, asStringArray(payload.evidence));
        const rubric = scoreAgent(agent, state.mode);
        agent.rubricScore = rubric;
        adopted = true;
      }
    } catch (err) {
      emit(state, ctx, `psyop ${agent.id} skipped: ${redact(err instanceof Error ? err.message : String(err))}`);
    }
    let after = before;
    if (!adopted) {
      agent.sources = kept.sources;
      agent.dropped = kept.dropped;
      agent.evidence = kept.evidence;
      agent.output = kept.output;
      agent.verdict = kept.verdict;
      agent.score = kept.score;
      agent.reality = before;
    } else {
      after = realityScore(agent).score;
      agent.reality = after;
      const rubric = agent.rubricScore ?? scoreAgent(agent, state.mode);
      agent.rubricScore = rubric;
      agent.score = Math.max(0, rubric - Math.round((100 - after) / 10));
    }
    state.evolution.push({
      at,
      generation,
      island: agent.island ?? 0,
      kind: "psyop",
      agentId: agent.id,
      detail: adopted ? `reality ${before} → ${after}; warden kept the re-check` : `reality ${before}; re-check failed the warden, sources kept`,
    });
  }
}

async function runGeneration(state: RunState, ctx: Ctx, generation: number): Promise<void> {
  const calls0 = generation === 1 ? 0 : state.spend.calls;
  const tokens0 = generation === 1 ? 0 : state.spend.tokens;
  const genStart = ctx.now();
  const verifiedBefore = state.firstVerifiedAt;
  strategiesFromDrones(state, generation);
  if (ctx.evolve) await openEcology(state, ctx, generation);
  let promoted = false;
  for (let spin = 0; spin < 40; spin++) {
    const stop = killed(state, ctx.now());
    if (stop) {
      state.stoppedReason = stop;
      state.status = stop.includes("runaway") || stop.includes("kill") ? "killed" : "partial";
      emit(state, ctx, `STOP ${stop}`);
      recordGeneration(state, ctx, generation, genStart, calls0, tokens0, verifiedBefore);
      await persist(state);
      return;
    }
    if (state.selection === "first-pass" && hasVerifiedPass(state, generation)) {
      for (const agent of state.agents) {
        if (agent.generation === generation && agent.status === "pending" && agent.caste === "drone") {
          markDropout(agent, "first-pass already holds a verified result", iso(ctx.now()));
          emit(state, ctx, `dropout ${agent.id}: first-pass`);
        }
      }
    }
    const wave = nextWave({ agents: state.agents, generation });
    if (wave.length === 0) {
      if (!promoted && ctx.evolve) {
        promoted = true;
        const spawned = await tryPromote(state, ctx, generation);
        if (spawned) continue;
      }
      break;
    }
    await pool(state.caps.concurrency, wave, async (agent) => {
      if (agent.caste === "broodmother") await executeBroodmother(state, ctx, agent);
      else await executeDrone(state, ctx, agent);
    });
  }
  await closeWardens(state, ctx, generation);
  await runAssayer(state, ctx, generation);
  if (ctx.evolve) await closeEcology(state, ctx, generation);
  recordGeneration(state, ctx, generation, genStart, calls0, tokens0, verifiedBefore);
  await persist(state);
}

function recordGeneration(
  state: RunState,
  ctx: Ctx,
  generation: number,
  genStart: number,
  calls0: number,
  tokens0: number,
  verifiedBefore: string | undefined,
): void {
  const drones = state.agents.filter((a) => a.generation === generation && a.caste === "drone");
  const sources = drones.flatMap((a) => a.sources);
  const verified = sources.filter((s) => s.verified).length;
  const geneIds = [...new Set(drones.flatMap((a) => a.geneIds ?? []))];
  const wildGenesUsed = geneIds.filter((id) => {
    const gene = geneById(ctx.pool, id);
    return Boolean(gene && (gene.pool === "wild" || gene.wildOrigin));
  }).length;
  const breakthroughs = settlePool(
    ctx.pool,
    drones.map((a) => ({ geneIds: a.geneIds ?? [], fired: a.status === "fired", heldOut: heldOutScore(a) })),
  );
  savePool(ctx.poolPath, ctx.pool);
  const ids = new Set(drones.map((d) => d.id));
  state.timings = [
    ...(state.timings ?? []),
    {
      generation,
      startMs: genStart,
      endMs: ctx.now(),
      calls: state.spend.calls - calls0,
      tokens: state.spend.tokens - tokens0,
      assayerScore: state.agents.find((a) => a.caste === "assayer")?.score ?? state.synthesis?.score ?? 0,
      verifiedClaimRate: sources.length === 0 ? 0 : verified / sources.length,
      timeToFirstVerifiedMs: !verifiedBefore && state.firstVerifiedAt ? Math.max(0, Date.parse(state.firstVerifiedAt) - genStart) : null,
      agentsSpawned: state.agents.filter((a) => a.generation === generation).length,
      fired: drones.filter((a) => a.status === "fired").length,
      promoted: state.promotions.filter((p) => ids.has(p.fromId)).length,
      uniqueGenes: geneIds.length,
      wildGenesUsed,
      wildBreakthroughs: breakthroughs,
    },
  ];
}

function publishLedger(state: RunState, ctx: Ctx): void {
  const have = new Set(readLedger(ctx.ledgerPath).filter((row) => row.runId === state.id).map((row) => row.generation));
  for (const row of rowsFromRun(state)) {
    if (have.has(row.generation)) continue;
    appendLedger(ctx.ledgerPath, row);
  }
}

function plantDrama(agents: AgentNode[], provider: ProviderName): void {
  if (provider !== "mock") return;
  const drones = agents.filter((a) => a.caste === "drone" && a.generation === 1);
  if (drones.length === 0) return;
  const winner = drones[0]!;
  const saboteur = drones[drones.length - 1]!;
  winner.prompt = `SEED: winner\n${winner.prompt}`;
  if (saboteur.id !== winner.id) saboteur.prompt = `DRAMA: fire-me\n${saboteur.prompt}`;
}

function failureNotes(state: RunState): string[] {
  const fromHypeman = state.firings
    .filter((f) => f.action === "FIRED" || f.action === "RAGE")
    .map((f) => `${f.slice}: ${f.reason}`);
  const fromWarden = state.agents.flatMap((a) => a.dropped.slice(0, 2).map((d) => `${a.slice}: ${d.reason}`));
  return [...fromHypeman, ...fromWarden].slice(0, 6);
}

function spawnNextGeneration(state: RunState, ctx: Ctx, generation: number): boolean {
  const parents = state.strategies.filter((s) => s.score > 0 || s.generation === 1);
  const pool = parents.length ? parents : state.strategies;
  const eligible = pool.filter((s) => canCarry(s, state.strategies));
  const kids = breed(eligible.length ? eligible : pool.slice(0, 1), Math.max(2, pool.length || 2), generation, {
    freeze: eligible.length === 0,
    reflections: failureNotes(state),
  });
  const why = failureNotes(state).join(" | ");
  for (const kid of kids) {
    const parentGenes = kid.parentIds.map((id) => state.strategies.find((s) => s.id === id)?.geneIds ?? []).filter((ids) => ids.length > 0);
    const bred = breedGenes(parentGenes, ctx.pool, state.topic, kid.angle, ctx.wildness, ctx.rng, why);
    kid.geneIds = bred.geneIds;
    kid.wild = bred.wild;
    const found = scavenge(bred.geneIds, state.remains ?? [], ctx.rng);
    if (found) {
      kid.geneIds = [...bred.geneIds, found];
      state.evolution.push({ at: iso(ctx.now()), generation, island: 0, kind: "scavenge", agentId: kid.id, detail: `scavenged ${found}` });
    }
    kid.prompt = guardPrompt(kid.prompt, bred.prompt);
  }
  state.strategies.push(...kids);
  const room = state.caps.maxAgents - liveAgentCount(state.agents, generation);
  if (room < 2) {
    state.gaps.push({ slice: "generation", generation, reason: `generation ${generation} skipped: agent cap` });
    emit(state, ctx, `generation ${generation} skipped: agent cap`);
    return false;
  }
  const scout = state.agents.find((a) => a.caste === "scout");
  const redeemRoom = room > 4 ? 2 : 0;
  const n = Math.min(room - redeemRoom, Math.max(2, Math.min(6, kids.length || 2)));
  for (let i = 0; i < n; i++) {
    const strat = kids[i % Math.max(1, kids.length)];
    const slice = (strat?.angle ?? `gen-${i}`).slice(0, 40);
    const drone = blank({
      id: `d-g${generation}-${String(i + 1).padStart(2, "0")}`,
      caste: "drone",
      parentId: scout?.id ?? null,
      depth: 1,
      generation,
      slice,
      model: modelFor("drone", ctx.models, ctx.online, ctx.tiers, (strat?.score ?? 0) >= 75 ? "strong" : "cheap"),
      prompt: strat?.prompt ?? state.topic,
    });
    drone.tier = (strat?.score ?? 0) >= 75 ? "strong" : "cheap";
    if (strat) {
      drone.strategyId = strat.id;
      drone.geneIds = strat.geneIds ? [...strat.geneIds] : undefined;
      drone.wild = strat.wild;
    }
    state.agents.push(drone);
  }
  emit(state, ctx, `generation ${generation} hatched ${n} drones from the winning strategies`);
  return true;
}

function predicateMet(state: RunState): boolean {
  const slices = [...new Set(state.agents.filter((a) => a.caste === "drone").map((a) => a.slice))];
  if (slices.length === 0) return false;
  return slices.every((slice) =>
    state.agents.some((a) => a.slice === slice && a.verdict === "PASS" && a.evidence.length > 0 && a.status !== "fired"),
  );
}

function recordSliceGaps(state: RunState): void {
  const slices = [...new Set(state.agents.filter((a) => a.caste === "drone").map((a) => a.slice))];
  for (const slice of slices) {
    const group = state.agents.filter((a) => a.caste === "drone" && a.slice === slice);
    const standing = sliceStanding(group);
    const already = state.gaps.some((g) => g.slice === slice);
    if (standing === "pass" || already) continue;
    const gen = group[0]?.generation ?? 1;
    const reason = standing === "partial" ? partialGap(group) : "no verified pass for this slice";
    state.gaps.push({ slice, generation: gen, reason });
  }
}

async function finish(state: RunState, ctx: Ctx): Promise<void> {
  recordSliceGaps(state);
  const met = predicateMet(state);
  if (!state.stoppedReason) {
    state.status = met ? "complete" : "partial";
  }
  const scribe = state.agents.find((a) => a.caste === "scribe");
  if (scribe) {
    scribe.status = "pass";
    scribe.verdict = "PASS";
    scribe.model = "local";
    scribe.output = "Wrote report.md from verified state. Unverified citations stayed out.";
    scribe.finishedAt = iso(ctx.now());
    scribe.score = met ? 90 : 70;
  }
  const hypeman = state.agents.find((a) => a.caste === "hypeman");
  if (hypeman) {
    hypeman.status = "pass";
    hypeman.verdict = "PASS";
    hypeman.model = "local";
    hypeman.output = `${state.firings.length} hypeman actions, ${state.promotions.length} promotions.`;
    hypeman.finishedAt = iso(ctx.now());
  }
  if (ctx.ecology.rivals >= 2) {
    const lastGen = state.agents.reduce((max, agent) => Math.max(max, agent.generation), 1);
    const judged = judgeRivals(state.agents, iso(ctx.now()), lastGen);
    state.evolution.push(...judged.events);
  }
  if (ctx.evolve) await bury(state, ctx, state.agents.reduce((max, agent) => Math.max(max, agent.generation), 1));
  state.cacheHits = ctx.board.hits;
  if (ctx.fuse && state.goal) {
    const living = state.agents.filter((agent) => agent.caste === "drone" && agent.status !== "fired" && agent.status !== "dropped");
    const top = [...living].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 2);
    const ids = fuseGenes(top[0]?.geneIds ?? [], top[1]?.geneIds ?? top[0]?.geneIds ?? [], ctx.rng);
    const skill = championSkill(state.topic, state.goal.finishLine, championLines(ctx.pool, ids));
    const file = path.join(state.runDir, "champion", "SKILL.md");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, skill);
    state.championPath = file;
  }
  state.finishedAt = iso(ctx.now());
  publishLedger(state, ctx);
  if (ctx.book && state.messages.length > 0) {
    const plains = state.messages.map((m) => decode(m.wire, ctx.book as Codebook));
    const next = evolve(ctx.book, plains, { prune: false });
    writeCodebook(path.join(state.runDir, "hivespeak.json"), next);
  }
  const report = renderReport(state);
  await writeFile(path.join(state.runDir, "report.md"), report);
  await persist(state);
  emit(state, ctx, `${state.status} → ${path.join(state.runDir, "report.md")}`);
}

function assertInside(parent: string, child: string): void {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`refusing to touch ${child} outside ${parent}`);
  }
}

export async function runSwarm(opts: RunOptions, injected?: Partial<Ctx> & { providerName?: ProviderName }): Promise<RunResult> {
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  loadDotEnv(cwd);
  const file = loadConfigFile(cwd, opts.configPath);
  const providerName =
    injected?.providerName ??
    detectProvider(process.env, opts.provider || file.provider || process.env.SWARM_PROVIDER) ??
    (opts.dryRun ? "mock" : null);

  const { caps, notes } = effectiveCaps({
    agents: opts.agents ?? file.caps?.agents,
    depth: opts.depth ?? file.caps?.depth,
    generations: opts.generations ?? file.caps?.generations,
    concurrency: opts.concurrency ?? file.caps?.concurrency,
    budgetUsd: opts.budgetUsd ?? file.caps?.budgetUsd ?? (process.env.SWARM_BUDGET_USD ? Number(process.env.SWARM_BUDGET_USD) : undefined),
    noLimits: opts.noLimits,
    stallMs: opts.stallMs,
    maxCalls: opts.maxCalls,
    maxTokens: opts.maxTokens,
  });

  const modeHint = opts.mode && opts.mode !== "auto" ? opts.mode : file.mode ?? inferMode(opts.topic);
  const selection: SelectionRule = opts.selection ?? file.selection ?? (modeHint === "code" ? "best-of" : "rank-all");
  const logs: string[] = [];
  const log = injected?.log ?? ((line: string) => {
    logs.push(line);
    console.log(line);
  });

  if (opts.dryRun) {
    const plan = planRoster({
      agents: caps.maxAgents,
      depth: caps.maxDepth,
      mode: modeHint,
      generations: caps.maxGenerations,
      slices: SLICE_BANK[modeHint],
    });
    const frame = frameFor(modeHint, selection);
    const dryText = formatDryRun(opts.topic, modeHint, plan, [
      `selection: ${selection}`,
      `done: ${frame.donePredicate}`,
      `shape: ${frame.shape}`,
      `hivespeak: ${(opts.hivespeak !== undefined ? opts.hivespeak : file.hivespeak !== "off") ? "on" : "off"}`,
      ...notes,
    ]);
    log(dryText);
    return { dryText, exitCode: 0, stdout: logs.join("\n") };
  }

  if (!providerName) {
    const message = "No model provider. Set OPENROUTER_API_KEY (or OPENAI, GROQ, GOOGLE, ANTHROPIC), or pass --provider mock.";
    log(`[swarm] ${message}`);
    return { exitCode: 1, stdout: message };
  }

  const resolved = resolveModels(providerName, process.env, file.models);
  if (resolved.note) log(`[swarm] ${resolved.note}`);

  const llm =
    injected?.llm ??
    (providerName === "mock"
      ? createMockLlm()
      : providerName === "codex"
        ? createCodexProvider({ concurrency: opts.codexConcurrency ?? file.codexConcurrency ?? 2 })
        : createProvider(providerName, process.env));
  const fetchImpl = injected?.fetchImpl ?? (providerName === "mock" ? createMockFetch() : fetch);
  const search =
    injected?.search ??
    (providerName === "mock"
      ? async (query: string) => ({ hits: mockSearch(query), provider: "mock", error: undefined })
      : async (query: string) => searchWeb(query, process.env));

  const workdir = path.resolve(opts.workdir ?? cwd);
  await mkdir(workdir, { recursive: true });
  const lexicon = loadCodebook(cwd);
  const hiveOn = opts.hivespeak !== undefined ? opts.hivespeak : file.hivespeak !== "off";
  const hivemind = loadHivemind(cwd, opts.hivemind ?? file.hivemind);
  const system = assembleSystem(hivemind, hiveOn ? lexicon : null);
  const pool = loadPool(cwd);
  const wildness = clamp01(opts.wildness ?? file.wildness ?? 0.2);
  const rng = mulberry32((opts.taskId ?? opts.topic).length * 997 + (opts.agents ?? 24));
  const board = emptyBoard();

  let state: RunState;
  if (opts.resume) {
    const runDir = path.resolve(cwd, opts.resume);
    assertInside(workdir, runDir);
    const raw = await readFile(path.join(runDir, "run.json"), "utf8");
    state = JSON.parse(raw) as RunState;
    for (const agent of state.agents) {
      if (agent.status === "running") agent.status = "pending";
    }
    if (!state.messages) state.messages = [];
    if (!state.evolution) state.evolution = [];
    if (!state.autopsies) state.autopsies = [];
    if (!state.timings) state.timings = [];
    if (!state.providerErrors) state.providerErrors = [];
    if (!state.taskId) state.taskId = opts.taskId ?? "adhoc";
    if (!state.remains) state.remains = [];
    if (!state.bestByGen) state.bestByGen = [];
    if (state.status !== "running") {
      const ctx = await makeCtx();
      await finish(state, ctx);
      return { state, exitCode: 0, stdout: logs.join("\n") };
    }
  } else {
    const now = injected?.now?.() ?? Date.now();
    const runDir = path.join(workdir, "brood-runs", stamp(now));
    assertInside(workdir, runDir);
    await mkdir(path.join(runDir, "sandbox"), { recursive: true });
    const frame = frameFor(modeHint, selection);
    state = {
      version: 1,
      id: stamp(now),
      topic: opts.topic,
      mode: modeHint,
      selection,
      donePredicate: frame.donePredicate,
      shape: frame.shape,
      startedAt: iso(now),
      status: "running",
      caps,
      spend: { calls: 0, tokens: 0, usd: 0 },
      agents: [],
      firings: [],
      promotions: [],
      gaps: [],
      strategies: [],
      events: [],
      evolution: [],
      messages: [],
      remains: [],
      bestByGen: [],
      autopsies: [],
      runDir,
      taskId: opts.taskId ?? "adhoc",
      timings: [],
      providerErrors: [],
    };
  }

  const ctx = await makeCtx();
  for (const note of notes) emit(state, ctx, note);

  async function makeCtx(): Promise<Ctx> {
    return {
      llm,
      models: resolved.models,
      fetchImpl: cachingFetch(board, fetchImpl as FetchLike),
      search,
      now: injected?.now ?? (() => Date.now()),
      log,
      sandbox: path.join(state.runDir, "sandbox"),
      online: providerName === "openrouter" && !process.env.TAVILY_API_KEY && !process.env.BRAVE_API_KEY && !process.env.EXA_API_KEY && !process.env.SERPER_API_KEY,
      book: hiveOn ? lexicon : null,
      lexicon,
      system,
      pool,
      poolPath: path.join(cwd, "genepool.json"),
      ledgerPath: path.join(cwd, "swarm-ledger.jsonl"),
      wildness,
      rng,
      taskId: opts.taskId ?? "adhoc",
      evolve: opts.evolve !== false && !opts.solo,
      tiers: {
        cheap: opts.cheapModel || file.cheapModel || (providerName === "mock" ? "mock-cheap" : providerName === "codex" ? "codex" : resolved.models.drone),
        strong: opts.strongModel || file.strongModel || (providerName === "mock" ? "mock-strong" : providerName === "codex" ? "codex" : resolved.models.scout),
      },
      fuse: opts.fuse ?? file.fuse ?? true,
      board,
      ecology: ecologyDefaults(caps.maxAgents, {
        islands: opts.islands,
        rivals: opts.rivals,
        extinction: opts.extinction,
        extinctChance: opts.extinctChance,
        extinctStagnant: opts.extinctStagnant,
        lifespan: opts.lifespan,
      }),
    };
  }

  if (!opts.resume) {
    const ctxNow = ctx;
    const localSpec = tearGoal(state.topic);
    const asker = blank({
      id: "interrogator",
      caste: "interrogator",
      parentId: null,
      depth: 0,
      generation: 1,
      slice: "goal",
      model: ctxNow.tiers.strong,
      prompt: renderSpec(localSpec),
    });
    let spec = localSpec;
    try {
      const text = await complete(
        state,
        ctxNow,
        asker,
        `${renderSpec(localSpec)}\nTOPIC: ${state.topic}\nJSON {"objective":"...","finishLine":"...","checks":["..."],"outOfScope":["..."],"assumptions":["..."]}`,
        400,
      );
      spec = mergeSpec(localSpec, extractJson(text));
    } catch (err) {
      const message = redact(err instanceof Error ? err.message : String(err));
      noteProviderError(state, ctxNow, `interrogator: ${message}`);
    }
    asker.output = renderSpec(spec);
    asker.verdict = "PASS";
    asker.status = "pass";
    asker.evidence = spec.assumptions;
    asker.score = 80;
    asker.finishedAt = iso(ctxNow.now());
    state.goal = spec;
    state.goalWire = ctxNow.book ? encode(renderSpec(spec), ctxNow.book) : renderSpec(spec);
    if (opts.interrogate || file.interrogate) {
      for (const question of spec.questions) emit(state, ctxNow, `QUESTION ${question}`);
      for (const assumption of spec.assumptions) emit(state, ctxNow, `ASSUME ${assumption}`);
    }
    const probe = blank({
      id: "scout-probe",
      caste: "scout",
      parentId: null,
      depth: 0,
      generation: 1,
      slice: "frame",
      model: resolved.models.scout,
    });
    let slices = opts.slices?.length ? opts.slices.map((s) => s.slice(0, 40)) : SLICE_BANK[state.mode];
    let scoutOutput = "Heuristic roster. Scout had nothing to add.";
    let scoutStatus: AgentStatus = "pass";
    try {
      const text = await complete(
        state,
        ctxNow,
        probe,
        `${state.goalWire ?? ""}\nROLE: scout\nTOPIC: ${state.topic}\nMODE_HINT: ${state.mode}\nJSON {"mode":"research|refs|code|ideas","slices":["short-names"],"notes":"..."}\n${phraseOf(ctxNow.lexicon, "ICC", "Do not ask questions. If blocked, pick the mode anyway.")}`,
        500,
      );
      const payload = extractJson(text) as Payload | null;
      const nextMode = sanitizeMode(payload?.mode, state.mode);
      if (nextMode !== state.mode) {
        state.mode = nextMode;
        const frame = frameFor(state.mode, state.selection);
        state.donePredicate = frame.donePredicate;
        state.shape = frame.shape;
      }
      slices = sanitizeSlices(payload?.slices, state.mode);
      scoutOutput = distill(typeof payload?.notes === "string" ? payload.notes : text, 600);
    } catch (err) {
      scoutStatus = "issues";
      const message = redact(err instanceof Error ? err.message : String(err));
      scoutOutput = `Scout model failed, heuristic roster stands. ${message}`;
      noteProviderError(state, ctxNow, `scout: ${message}`);
    }

    if (opts.slices?.length) slices = opts.slices.map((s) => s.slice(0, 40));
    const plan = planRoster({
      agents: state.caps.maxAgents,
      depth: state.caps.maxDepth,
      mode: state.mode,
      generations: state.caps.maxGenerations,
      slices,
    });
    let roster = materialize(plan.nodes, resolved.models, 1, ctxNow.tiers);
    if (opts.solo) {
      const support = roster.filter((a) => a.caste === "scout" || a.caste === "assayer" || a.caste === "scribe" || a.caste === "hypeman");
      const solo = blank({
        id: "d-solo",
        caste: "drone",
        parentId: support.find((a) => a.caste === "scout")?.id ?? null,
        depth: 1,
        generation: 1,
        slice: slices[0] ?? "task",
        model: modelFor("drone", resolved.models, false, ctxNow.tiers, "cheap"),
      });
      roster = [...support, solo];
    }
    const scout = roster.find((a) => a.caste === "scout");
    if (scout) {
      scout.output = scoutOutput;
      scout.verdict = scoutStatus === "pass" ? "PASS" : "ISSUES";
      scout.status = scoutStatus;
      scout.evidence = slices.map((s) => `slice ${s}`);
      scout.score = 80;
      scout.finishedAt = iso(ctxNow.now());
      scout.calls = probe.calls;
      scout.tokens = probe.tokens;
    }
    state.components = decompose(state.goal ?? tearGoal(state.topic), slices);
    state.agents = [asker, ...roster];
    state.strategies = seedStrategies(state.topic, slices);
    for (const agent of state.agents) {
      if (agent.caste !== "drone") continue;
      const strat = state.strategies.find((s) => s.angle === agent.slice) ?? state.strategies[state.agents.filter((x) => x.caste === "drone").indexOf(agent) % state.strategies.length];
      if (!strat) continue;
      agent.strategyId = strat.id;
      agent.prompt = strat.prompt;
    }
    stampStrategies(state.strategies, ctxNow.pool, state.topic, ctxNow.wildness, ctxNow.rng);
    for (const agent of state.agents) {
      if (agent.caste !== "drone") continue;
      const strat = state.strategies.find((s) => s.id === agent.strategyId);
      if (!strat) continue;
      agent.prompt = strat.prompt;
      agent.geneIds = strat.geneIds ? [...strat.geneIds] : undefined;
      agent.wild = strat.wild;
      agent.tier = "cheap";
    }
    plantDrama(state.agents, providerName);
    assignSlots(state.agents, ctxNow.ecology.islands, ctxNow.ecology.rivals);
    emit(state, ctxNow, `roster ${roster.length} planned, headroom ${plan.headroom}, mode ${state.mode}`);
    await persist(state);
  }

  const maxGen = ctx.evolve ? state.caps.maxGenerations : 1;
  for (let generation = 1; generation <= maxGen; generation++) {
    if (generation > 1 && !state.agents.some((a) => a.generation === generation)) {
      const hatched = spawnNextGeneration(state, ctx, generation);
      if (!hatched) break;
    }
    const pending = state.agents.some((a) => a.generation === generation && (a.status === "pending" || a.status === "running"));
    if (!pending && generation === 1 && opts.resume) continue;
    await runGeneration(state, ctx, generation);
    if (state.status === "killed" || state.stoppedReason) break;
  }

  await finish(state, ctx);
  return { state, exitCode: 0, stdout: logs.join("\n") };
}
