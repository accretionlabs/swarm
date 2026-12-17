#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { doctor } from "./config.js";
import { runSwarm, type RunOptions } from "./engine.js";
import { exportPack, importPack, loadPool, savePool } from "./genes.js";
import { bundledCodebook, decode, decodeFile, evolve, loadCodebook, measureSavings, plainsFromRuns, writeCodebook } from "./hivespeak.js";
import { loadTasks, readLedger, renderTable, writeStats } from "./stats.js";
import type { Mode, SelectionRule } from "./types.js";

const BANNER = String.raw`
  ____  __    __    _    ____  __  __
 / ___|| |  | | |  / \  |  _ \|  \/  |
 \___ \| |  | | | / _ \ | |_) | |\/| |
  ___) | |__| | |/ ___ \|  _ <| |  | |
 |____/ \____/|_/_/   \_\_| \_\_|  |_|
        We are the swarm.
`.replace(/^\n/, "").replace(/\s+$/, "");

const HELP = `${BANNER}

Fire the useless. Breed the winners.

Usage:
  swarm [count] <topic>
  swarm --dry-run 100 best indie roguelike mechanics
  swarm --provider mock --agents 12 --depth 3 "topic"
  swarm --no-limits --generations 4 "topic"
  swarm --resume brood-runs/<id>
  swarm doctor

Flags:
  --dry-run         Print the roster, tree, and estimated calls. No keys, no models.
  --agents N        Live agents per generation. A leading number does the same thing: swarm 30 <topic>
  --depth N         How deep a drone may be promoted. Default 3.
  --generations N   Breed winning prompts into the next generation. Default 2.
  --mode MODE       research | refs | code | ideas | auto
  --selection RULE  first-pass | rank-all | best-of
  --provider NAME   openrouter | openai | groq | google | anthropic | codex | mock
  --wildness 0..1   Share of genomes that carry a wild gene. Default 0.2.
  --codex-concurrency N   Parallel codex exec calls. Default 2.
  --islands N       Isolated sub-hives. Default 1 under 24 agents, else more.
  --rivals N        Competing hives. Default 1.
  --lifespan N      Generations before a drone ages out. Default 3.
  --extinction      Opt in to mass extinction after stagnant generations.
  --extinct-chance P  With --extinction, also roll this probability each generation.
  --budget USD      Stop when the blended estimate crosses this.
  --concurrency N   Drones in flight at once.
  --workdir DIR     Sandbox root. Default: the current directory.
  --resume DIR      Continue a brood-runs/<id> directory.
  --config FILE     swarm.config.json
  --no-limits       Raise the caps. The runaway kill switch stays armed.
  --hivespeak on|off  Compress agent traffic. Default on. Humans still get English.
  --hivemind PATH   Override HIVEMIND.md. This file is never evolved.
  --interrogate     Print the questions the swarm answered for itself.
  --cheap-model M   Model for drones and routine castes.
  --strong-model M  Model for the interrogator, broodmother, and final judge.
  --no-fuse         Skip the champion skill at the end of the run.
  --doctor          Show which keys are set. Never prints values.
  -h, --help

  swarm hivespeak decode <file>
  swarm hivespeak evolve [brood-runs]
  swarm hivespeak bench
  swarm stats
  swarm stats run [--generations N] [--provider mock]
  swarm bench [--provider mock|codex]
  swarm genes export [gene-pack.json]
  swarm genes import <gene-pack.json>

This burns tokens on purpose. Caps are the seatbelt.
`;

interface Args {
  help: boolean;
  doctor: boolean;
  dryRun: boolean;
  noLimits: boolean;
  agents?: number;
  depth?: number;
  generations?: number;
  mode?: Mode | "auto";
  selection?: SelectionRule;
  provider?: string;
  workdir?: string;
  resume?: string;
  config?: string;
  budget?: number;
  concurrency?: number;
  hivespeak?: boolean;
  hivemind?: string;
  wildness?: number;
  codexConcurrency?: number;
  islands?: number;
  rivals?: number;
  lifespan?: number;
  extinction?: boolean;
  extinctChance?: number;
  interrogate?: boolean;
  cheapModel?: string;
  strongModel?: string;
  fuse?: boolean;
  topic: string;
}

export function parseArgv(argv: string[]): Args | { error: string } {
  const positionals: string[] = [];
  const out: Args = { help: false, doctor: false, dryRun: false, noLimits: false, topic: "" };
  const need = (flag: string, i: number): string => {
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) return "";
    return value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--doctor" || arg === "doctor") out.doctor = true;
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--no-limits") out.noLimits = true;
    else if (arg === "--extinction") out.extinction = true;
    else if (arg === "--interrogate") out.interrogate = true;
    else if (arg === "--no-fuse") out.fuse = false;
    else if (arg === "--fuse") out.fuse = true;
    else if (arg === "--agents" || arg === "--depth" || arg === "--generations" || arg === "--budget" || arg === "--concurrency" || arg === "--wildness" || arg === "--codex-concurrency" || arg === "--islands" || arg === "--rivals" || arg === "--lifespan" || arg === "--extinct-chance") {
      const value = need(arg, i);
      if (!value) return { error: `${arg} needs a number` };
      const n = Number(value);
      if (!Number.isFinite(n)) return { error: `${arg} needs a number` };
      if (arg === "--agents") out.agents = n;
      else if (arg === "--depth") out.depth = n;
      else if (arg === "--generations") out.generations = n;
      else if (arg === "--budget") out.budget = n;
      else if (arg === "--wildness") out.wildness = n;
      else if (arg === "--codex-concurrency") out.codexConcurrency = n;
      else if (arg === "--islands") out.islands = n;
      else if (arg === "--rivals") out.rivals = n;
      else if (arg === "--lifespan") out.lifespan = n;
      else if (arg === "--extinct-chance") out.extinctChance = n;
      else out.concurrency = n;
      i += 1;
    } else if (arg === "--hivespeak") {
      const value = need(arg, i);
      if (value !== "on" && value !== "off") return { error: "--hivespeak needs on or off" };
      out.hivespeak = value === "on";
      i += 1;
    } else if (arg === "--hivemind") {
      const value = need(arg, i);
      if (!value) return { error: "--hivemind needs a path" };
      out.hivemind = value;
      i += 1;
    } else if (arg === "--cheap-model" || arg === "--strong-model") {
      const value = need(arg, i);
      if (!value) return { error: `${arg} needs a model name` };
      if (arg === "--cheap-model") out.cheapModel = value;
      else out.strongModel = value;
      i += 1;
    } else if (arg === "--mode" || arg === "--selection" || arg === "--provider" || arg === "--workdir" || arg === "--resume" || arg === "--config") {
      const value = need(arg, i);
      if (!value) return { error: `${arg} needs a value` };
      if (arg === "--mode") {
        if (!["research", "refs", "code", "ideas", "auto"].includes(value)) return { error: `bad mode ${value}` };
        out.mode = value as Mode | "auto";
      } else if (arg === "--selection") {
        if (!["first-pass", "rank-all", "best-of"].includes(value)) return { error: `bad selection ${value}` };
        out.selection = value as SelectionRule;
      } else if (arg === "--provider") out.provider = value;
      else if (arg === "--workdir") out.workdir = value;
      else if (arg === "--resume") out.resume = value;
      else out.config = value;
      i += 1;
    } else if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    } else if (arg.startsWith("-")) {
      return { error: `unknown flag ${arg}` };
    } else {
      positionals.push(arg);
    }
  }

  if (positionals[0] && /^\d+$/.test(positionals[0])) {
    out.agents = out.agents ?? Number(positionals.shift());
  }
  out.topic = positionals.join(" ").trim();
  return out;
}

export async function main(argv: string[]): Promise<number> {
  if (argv[0] === "hivespeak") return hivespeakMain(argv.slice(1));
  if (argv[0] === "stats") return statsMain(argv.slice(1));
  if (argv[0] === "bench") return benchMain(argv.slice(1));
  if (argv[0] === "genes") return genesMain(argv.slice(1));
  const parsed = parseArgv(argv);
  if ("error" in parsed) {
    console.error(parsed.error);
    console.error("swarm --help");
    return 2;
  }
  if (parsed.help) {
    console.log(HELP);
    return 0;
  }
  if (parsed.doctor && !parsed.topic && !parsed.resume) {
    console.log(BANNER);
    console.log(doctor(process.env));
    return 0;
  }
  if (!parsed.topic && !parsed.resume) {
    console.error("Give Swarm a topic. Example: swarm 24 best indie roguelike mechanics");
    return 2;
  }

  console.log(BANNER);
  console.log("Fire the useless. Breed the winners.\n");

  const options: RunOptions = {
    topic: parsed.topic || "(resume)",
    agents: parsed.agents,
    depth: parsed.depth,
    generations: parsed.generations,
    mode: parsed.mode,
    selection: parsed.selection,
    noLimits: parsed.noLimits,
    dryRun: parsed.dryRun,
    workdir: parsed.workdir,
    provider: parsed.provider,
    resume: parsed.resume,
    configPath: parsed.config,
    budgetUsd: parsed.budget,
    concurrency: parsed.concurrency,
    hivespeak: parsed.hivespeak,
    hivemind: parsed.hivemind,
    wildness: parsed.wildness,
    codexConcurrency: parsed.codexConcurrency,
    islands: parsed.islands,
    rivals: parsed.rivals,
    lifespan: parsed.lifespan,
    extinction: parsed.extinction,
    extinctChance: parsed.extinctChance,
    interrogate: parsed.interrogate,
    cheapModel: parsed.cheapModel,
    strongModel: parsed.strongModel,
    fuse: parsed.fuse,
  };
  const result = await runSwarm(options);
  return result.exitCode;
}

async function benchMain(argv: string[]): Promise<number> {
  const { renderBenchTable, runBench, writeBench } = await import("./bench.js");
  let provider = "mock";
  let agents = 6;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--provider") provider = argv[++i] || "mock";
    else if (argv[i] === "--agents") agents = Number(argv[++i]) || 6;
  }
  const cwd = process.cwd();
  const rows = await runBench({ provider, cwd, workdir: cwd, agents, log: () => {} });
  console.log(renderBenchTable(rows));
  console.log(`\nchart: ${writeBench(cwd, rows)}`);
  return 0;
}

async function statsMain(argv: string[]): Promise<number> {
  const cwd = process.cwd();
  const ledger = path.join(cwd, "swarm-ledger.jsonl");
  if (argv[0] === "run") {
    let generations = 1;
    let provider = "mock";
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === "--generations") generations = Number(argv[++i]) || 1;
      else if (argv[i] === "--provider") provider = argv[++i] || "mock";
    }
    const tasks = loadTasks(cwd);
    for (const task of tasks) {
      await runSwarm(
        {
          topic: task.topic,
          mode: task.mode,
          agents: 8,
          depth: 2,
          generations,
          provider,
          cwd,
          workdir: cwd,
          taskId: task.id,
        },
        { log: () => {} },
      );
    }
  }
  const rows = readLedger(ledger);
  if (rows.length === 0) {
    console.log("No ledger yet. Run `swarm stats run` to score the benchmark tasks.");
    return 0;
  }
  console.log(renderTable(rows));
  console.log(`\nchart: ${writeStats(cwd, rows)}`);
  return 0;
}

async function genesMain(argv: string[]): Promise<number> {
  const cwd = process.cwd();
  const pool = loadPool(cwd);
  if (argv[0] === "export") {
    const file = path.resolve(cwd, argv[1] ?? "gene-pack.json");
    writeFileSync(file, exportPack(pool));
    console.log(`exported ${pool.genes.length} genes to ${file}`);
    return 0;
  }
  if (argv[0] === "import") {
    if (!argv[1]) {
      console.error("swarm genes import <gene-pack.json>");
      return 2;
    }
    importPack(pool, readFileSync(path.resolve(cwd, argv[1]), "utf8"));
    savePool(path.join(cwd, "genepool.json"), pool);
    console.log(`gene pool now has ${pool.genes.length} genes in ${path.join(cwd, "genepool.json")}`);
    return 0;
  }
  console.error("swarm genes export|import");
  return 2;
}

async function hivespeakMain(argv: string[]): Promise<number> {
  const cmd = argv[0];
  const cwd = process.cwd();
  const book = loadCodebook(cwd);
  if (cmd === "decode") {
    const file = argv[1];
    if (!file) {
      console.error("swarm hivespeak decode <file>");
      return 2;
    }
    console.log(decodeFile(path.resolve(cwd, file), book));
    return 0;
  }
  if (cmd === "evolve") {
    const dir = path.resolve(cwd, argv[1] ?? "brood-runs");
    const plains = plainsFromRuns(dir, book);
    if (plains.length === 0) {
      console.error(`No messages under ${dir}`);
      return 1;
    }
    const next = evolve(book, plains, { prune: true });
    const out = path.join(cwd, "hivespeak.json");
    writeCodebook(out, next);
    console.log(`Hivespeak generation ${next.generation} wrote ${out} (${next.codes.length} codes from ${plains.length} messages). HIVEMIND.md was not touched.`);
    return 0;
  }
  if (cmd === "bench") {
    const { mkdtemp } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const book = bundledCodebook();
    const workdir = await mkdtemp(path.join(tmpdir(), "swarm-bench-"));
    const result = await runSwarm(
      {
        topic: "best indie roguelike mechanics",
        agents: 12,
        depth: 3,
        generations: 1,
        mode: "research",
        provider: "mock",
        hivespeak: true,
        workdir,
        cwd: workdir,
      },
      { log: () => {} },
    );
    const wires = (result.state?.messages ?? []).filter((m) => m.kind === "scout" || m.kind === "brief" || m.kind === "assayer");
    const plains = wires.map((m) => decode(m.wire, book));
    const savings = measureSavings(plains, book);
    console.log(JSON.stringify({ ...savings, savingsPct: Number(savings.savingsPct.toFixed(1)) }, null, 2));
    return result.exitCode;
  }
  console.error("swarm hivespeak decode|evolve|bench");
  return 2;
}

const invoked = process.argv[1] && (process.argv[1].endsWith("cli.js") || process.argv[1].endsWith("cli.ts") || process.argv[1].endsWith("swarm"));
if (invoked) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
