```
  ____  __    __    _    ____  __  __
 / ___|| |  | | |  / \  |  _ \|  \/  |
 \___ \| |  | | | / _ \ | |_) | |\/| |
  ___) | |__| | |/ ___ \|  _ <| |  | |
 |____/ \____/|_/_/   \_\_| \_\_|  |_|
        We are the swarm.
```

**We are the swarm.**

Fire the useless. Breed the winners.

> Swarm is an experiment in whether AI agents can evolve instead of just being prompted. Rather than giving one agent a task, Swarm unleashes a population of them. Each one carries its own "genes", meaning its strategies, habits and quirks. They compete on the same goal, the best ones survive and breed, the weak ones die, and every death gets an autopsy so the swarm learns why it failed. Reality Checkers hunt down hallucinations and hype, and islands, aging, gene theft and redemption keep the population from getting stale. The goal is simple: prove that a swarm under natural selection can beat a single agent on real, checkable tasks, and make that power one command away in Claude Code, Cursor and Codex. We are the swarm.

## What makes Swarm different

- **Natural selection with genes.** Each agent is a small set of strategies. Weak ones are fired. Winners are bred by crossover and mutation, and the next generation keeps a note on why the last ones died.
- **Reality Checkers.** A predator caste scores hallucinations, unsupported claims, glaze, and contradictions. A flaw counts only when it matches the output.
- **The Coroner.** Every death gets an autopsy from a fixed cause list. The implicated genes lose fitness, and the "how to improve" line is what a fired agent dreams from.
- **Islands, rivals, and redemption.** Sub-hives evolve apart and migrate. Rival hives compete and the winner absorbs the loser's best genes. A fired agent is reborn only when a new probe beats the surviving median. Aging, gene theft, and opt-in extinction keep the pool from settling.
- **Hivespeak.** Agent-to-agent traffic can use a compressed code. The code evolves. `HIVEMIND.md` does not, so the hive cannot drift away from its own creed.

Swarm is an evolving multi-agent system. The agents evolve: useless ones get fired, winners get promoted and cloned. The prompts evolve as genes: small subskills that cross, mutate, and keep a note on why the fired ones died. About 20% of each generation is wild on purpose. The language evolves: Hivespeak, a compressed code for agent-to-agent traffic. The identity does not. `HIVEMIND.md` is fixed, so the hive cannot drift away from its own creed.

It is an open-source recursive swarm orchestrator for people who have tokens to burn and a topic they want covered. Research, reference hunting, parallel code attempts, or a ranked pile of ideas. An Interrogator tightens the goal before the Scout designs the roster. Broodmothers split the work and give each slice a finish line. Drones distill. Wardens check that a citation's text is actually on the page. Reality Checkers kill unsupported references and read the Coroner's causes as a hit list. An Assayer picks a base and grafts. Hypemen escalate, then fire. A Scribe writes the report in English. The winning genes are fused into `brood-runs/<id>/champion/SKILL.md`.

## A tighter run

The Interrogator answers its own questions and writes the assumptions down. `--interrogate` prints those questions. It does not wait. The spec is passed to the Scout as Hivespeak. `--no-fuse` skips the champion file.

Reality Checkers are the same anti-agent caste. A cited page has to resolve, and the claimed text has to be in it. Bloated answers lose points. Causes the Coroner has already named become the next generation's hit list. A checker that kills a drone with a verified source loses fitness for that false kill. A drone that is still empty at the midpoint is dropped before another model call.

Drones use a cheap model. The Interrogator, Broodmother, and final judge use a strong one (`--cheap-model`, `--strong-model`, or the same keys in `swarm.config.json`). A lineage that scores 75 or better is promoted onto the strong model. Everyone else stays cheap. Fitness sorts on quality first. Tokens and time break ties only among drones that already cleared the quality bar. A fetched page and a repeated search stay on a hive board so the next drone reuses them.

Same mock task (`best indie roguelike mechanics`, 8 agents, 2 generations, research mode, Hivespeak on): **20 calls and 12143 tokens** before this pass, **19 calls and 11724 tokens** after. That run's board recorded 5 cache hits. One run, this machine.

## THIS BURNS TOKENS ON PURPOSE

Defaults are generous. A 24-agent run with two generations will call models until the caps hit. Set a budget. Read the dry-run estimate before you unleash it. `--no-limits` raises the caps. It does not remove the runaway kill switch (2000 agents, 20,000 calls, $2000, 2 hours).

## Install

The plugin is the primary path. The standalone CLI still works.

Claude Code, one shot from this repo's marketplace:

```bash
claude plugin marketplace add accretionlabs/swarm && claude plugin install swarm@accretionlabs
```

Cursor, one shot into the local plugin folder:

```bash
git clone --depth 1 https://github.com/accretionlabs/swarm.git "${HOME}/.cursor/plugins/local/swarm"
```

The plugin bundles the `/swarm` skill and the engine. The skill runs the bundled CLI (`$CLAUDE_PLUGIN_ROOT/dist/cli.js`, or `dist/cli.js` in the plugin root) when a model key or a Codex login is available, because that path does the scoring, the gene pool, and the stats. With no key and no Codex login, `/swarm` falls back to the host's native subagents. Build the engine once inside the plugin checkout if `dist/` is missing: `npm install`.

Standalone CLI, Node 20+. The only runtime dependency is `js-tiktoken`, used to check that Hivespeak codes are one token.

```bash
npm install
npx . --dry-run 24 "best indie roguelike mechanics"
```

After `npm install`, the `swarm` binary is `dist/cli.js`.

```bash
node dist/cli.js --provider mock --agents 12 --depth 3 "best indie roguelike mechanics"
```

Published (once the package is public):

```bash
npx @accretionlabs/swarm --dry-run 24 "best indie roguelike mechanics"
```

Docker, if you want a harder wall than the cwd jail:

```bash
docker build -t swarm .
docker run --rm -e OPENROUTER_API_KEY -e TAVILY_API_KEY -v "$PWD:/work" swarm --agents 12 "your topic"
```

## Config

Copy `.env.example` to `.env`. Copy `swarm.config.example.json` to `swarm.config.json`. Never commit keys.

Model keys, first hit wins unless `SWARM_PROVIDER` or `--provider` is set: `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `GOOGLE_API_KEY` or `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`. OpenRouter is the first-class API path. Warden model is forced off the drone model when they collide.

`--provider codex` skips the API key and runs each call through `codex exec --ephemeral --skip-git-repo-check --sandbox workspace-write` (prompt on stdin). The git-repo flag is what lets it run outside a trusted checkout. You need the Codex CLI installed and a ChatGPT login (`codex login`). Concurrency defaults to 2 (`--codex-concurrency` or `SWARM_CODEX_CONCURRENCY`) so a subscription does not get stampeded. Rate-limit replies back off and retry. A non-zero exit puts the CLI's stderr in the log and under **Provider errors** in the report. Swarm does not swap to another provider's model when a call fails. Codex stays on codex, or the agent is marked blocked. `swarm doctor` prints `cli: installed|missing` and `login: yes|no|unknown`. It does not print tokens or `auth.json`. It finds `codex` on `PATH`, and on Windows it also looks for the desktop app's bundled CLI at `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe`. Codex uses one CLI for every caste, so the warden is not a different model on that provider.

Search keys, first hit wins: `TAVILY_API_KEY`, `BRAVE_API_KEY`, `EXA_API_KEY`, `SERPER_API_KEY`. With no search key, OpenRouter drones fall back to a `:online` model. If there is still nothing to cite, the drone says so. Wardens drop any URL that does not resolve and support the claim. The report does not invent citations.

```bash
swarm doctor
```

prints which keys are set. It does not print values.

## Examples

```bash
swarm --dry-run 100 "best indie roguelike mechanics"
swarm --provider mock --agents 12 --depth 3 --generations 1 "best indie roguelike mechanics"
swarm --mode research --selection rank-all --agents 24 "how the 2008 financial crisis started"
swarm --mode code --selection best-of --agents 16 "build a one-file markov name generator"
swarm --mode refs --agents 20 "primary sources on the antoffee process"
swarm --mode ideas --generations 3 "names for a swarm orchestrator"
swarm --no-limits --budget 50 "a topic you actually want covered"
swarm --resume brood-runs/<id>
swarm --provider codex --codex-concurrency 2 --agents 12 "a topic, billed to ChatGPT"
swarm --wildness 0.35 --generations 3 "look for a weird mechanism"
swarm stats run --generations 2 --provider mock
swarm --hivespeak off --agents 8 "same topic, chatty wires"
swarm --hivemind ./my-hive.md "same topic, your creed"
swarm bench --provider mock
swarm hivespeak bench
swarm hivespeak decode brood-runs/<id>/run.json
swarm hivespeak evolve brood-runs
```

`/swarm 100 best indie roguelike mechanics` is the same shape: a count, then the topic.

Output lands in `./brood-runs/<timestamp>/report.md` and `run.json`. The report is English. The Evolution Log is the part you screenshot. `run.json` holds the tree, scores, firings, promotions, sources, and the Hivespeak wires. `--agents N` is the live population of one generation. Fired drones free their slot. The next generation gets its own N, so `--agents 6 --generations 3` still breeds. The runaway kill switch still counts every agent the process has created.

Modes: `research`, `refs`, `code`, `ideas`, or `auto` (the Scout's guess). Selection: `first-pass`, `rank-all`, `best-of`. Code defaults to `best-of`.

## Castes

| Caste | Job |
| --- | --- |
| Scout | Frames the topic and names the slices. |
| Broodmother | Owns a slice. A winning drone can be promoted into one and spawn a child swarm. |
| Drone | One slice. A distill, not a dump. `PASS`, `ISSUES`, or `BLOCKED`, with evidence. |
| Warden | Different model from the drone. Checks that each URL resolves and supports the claim. |
| Assayer | Scores, picks a base, grafts the strongest verified lines from the losers. |
| Hypeman | Timeouts, repeated output, empty evidence, low scores. Nudge, rage, fire. One respawn. |
| Scribe | Writes `report.md` from verified state. Humans never read Hivespeak. |

Any drone can become a broodmother for its slice, until the depth cap. Headroom in the roster is for respawn and promotion inside the generation. A dropped worker is N-1, logged, not a pass. A `PASS` with evidence clears a slice. An `ISSUES` verdict that still has findings is a partial gap and the report quotes those findings. An empty slice stays "no verified pass".

## Genes

A drone is a handful of genes, not one blob of prompt. Each gene is a short subskill: "Always cross-check 2 independent sources.", "Search forums first.", "Draft 3 alternatives, then pick." The seed lives in `genepool.seed.json`. The first run writes `genepool.json` next to you and keeps fitness there: uses, wins, fires, and a win rate.

Breeding is selection, crossover, and mutation. Selection is the existing fire-and-promote rule. Crossover swaps gene sets from two parents. Mutation rewrites, inserts, or deletes one gene. With a real model the rewrite is one LLM call that sees why the last agents failed. The mock and the fallback mutator do the same edit locally. `--wildness 0.2` (0 to 1) means about one genome in five carries a wild gene. Wild genes include an emotion family: last hope, unhinged confidence, the underdog genius, the contrarian, the remembered dream. A wild gene that verifies moves into the conventional pool and keeps `wildOrigin`, so `swarm stats` can show the breakthrough. A wild gene that gets fired stays wild.

HIVEMIND.md still wraps every call. Genes do not edit it. Guardrails in that file apply to conventional genes and wild ones.

```bash
swarm genes export gene-pack.json
swarm genes import gene-pack.json
```

That pack is the seam for a future shared pool. Nothing here phones home.

A seeded draw of 200 genomes at wildness 0.2 (mulberry32 seed 7) came out 40 wild, which is 20%.

## Stats

`swarm stats` reads `swarm-ledger.jsonl` and prints a table. It also writes `swarm-stats.html`, a self-contained page with an SVG of score, verified rate, and firings. Token spend is on the table so you can see the burn. It is not a number to minimize.

Each row is built from that run's `run.json` when the run finishes: timings, evolution events, and autopsies. Extinctions, migrations, and rival results use the generation on the event (a rival event is the last generation of the run, not generation 0). The calls column sums to `spend.calls` in the report.

`swarm stats run` executes the fixed tasks in `benchmarks/tasks.json` (copy that file into `./benchmarks/tasks.json` to extend it) so each generation is scored on the same work.

```bash
swarm stats
swarm stats run --generations 2 --provider mock
swarm bench --provider mock
```

Columns: Assayer score, Warden-verified claim rate, wall time, time to first verified result, calls, tokens, agents spawned, fired, promoted, distinct genes, wild genes used, and which wild genes broke through. When a generation redeemed anyone, the table adds that mean next to the fresh drones. The last line is early kills, cache hits, and how many coroner causes are on the hit list.

## SwarmBench

`swarm bench` runs `benchmarks/tasks.json` under three arms: a solo drone, a swarm with the same agent count and no firing or breeding, and full Swarm. The finish lines are in the task file. The code task has a hidden command. The research task has a fixed fact list and is scored by recall and precision of Warden-verified claims. The ideas task has a fixed rubric. The command prints the table and writes `swarm-bench.html`.

```bash
swarm bench --provider mock
swarm bench --provider codex
```

Measured once with `--provider mock` and `--agents 6` on this tree. Codex is not installed here, so there is no Codex column. Wall time is this machine, not a hosted box.

| task | arm | score | wall_ms | calls | tokens | detail |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| ok-fn | solo | 100 | 45 | 5 | 1705 | 1/1 tests |
| ok-fn | flat | 100 | 35 | 7 | 2545 | 1/1 tests |
| ok-fn | swarm | 100 | 83 | 20 | 7827 | 1/1 tests |
| rogue-year | solo | 100 | 5 | 3 | 1042 | recall 4/4 precision 2/2 |
| rogue-year | flat | 100 | 3 | 5 | 1944 | recall 4/4 precision 2/2 |
| rogue-year | swarm | 67 | 8 | 13 | 5528 | recall 4/4 precision 2/4 |
| roguelike-ideas | solo | 67 | 3 | 3 | 977 | three yes, failure yes, distinct no |
| roguelike-ideas | flat | 100 | 2 | 5 | 1811 | three yes, failure yes, distinct yes |
| roguelike-ideas | swarm | 100 | 6 | 13 | 5244 | three yes, failure yes, distinct yes |

On the research task the full swarm still recalled every fact, and two of its four verified claims were off the fact list, so precision dropped. Re-run the bench instead of trusting this table after you change the tasks.

## Mechanics

Each one is a small module in `src/ecology.ts` or `src/coroner.ts`, with a default. `HIVEMIND.md` still wraps every call and is never written.

**Reality Checkers** (`anti-agent`). They hunt empty evidence, claims whose sources failed the Warden, glaze and overclaim ("this is perfect", unearned confidence), and contradictions (always/never, can/cannot). A flaw counts only when it matches the drone's actual output, so a made-up finding does not score. Each drone gets a reality score from 0 to 100. That score nudges fitness and pays a credit when it stays at 70 or above. The checker's own fitness is the count of confirmed flaws. Its model is the Warden model when the provider has one that differs from the drone.

**Islands.** `--islands N`. Under 24 agents the default is 1. At 24 it becomes 2, at 48 it becomes 3. Flavors rotate: conventional, wild, research, contrarian. Every 2 generations the top drone on an island moves to the next one.

**Mass extinction is off unless you pass `--extinction`.** Then a run that has not improved its best score for 3 generations is wiped down to a couple of random survivors, and fresh wild genes stay available. `--extinct-chance 0.05` adds a roll on top of that. Without the flag, neither trigger runs.

**Aging and remains.** Drones last `--lifespan` generations (default 3). A champion that ages out drops its genes into a remains pool. Breeders can scavenge one, weighted toward the higher fitness.

**Gene stealing.** Inside an island, a lower-scoring drone may copy one gene from a higher-scoring neighbor before the next generation. Thefts are logged.

**Credits.** A verified source, an accepted graft, a reality score of at least 70, or a confirmed flaw pays credits. Breeding can weight genes by those votes. A finished drone with zero credits is starved.

**Dreams.** A fired drone gets one revision. The note it revises from is the Coroner's "how to improve" line. The new genome re-runs a short probe of its slice on the cheap drone model. The Assayer rubric and the Reality Checker score that probe. It is reborn with `redeemed` only when the score beats the median of the surviving drones. Stats print the redeemed mean next to the fresh mean. On one mock 12-agent research run the fired drone's probe scored 0 against a surviving median of 65, so it stayed dead. With `--lifespan 1 --extinction --extinct-stagnant 1` the surviving median was 0, and two probes scored 75 and 65 and were redeemed.

**Rival hives.** `--rivals 2` splits the drones. At the end, the higher mean score wins. The loser's lineage is fired. The winner keeps the loser's best genes.

**Psyops.** A Hypeman line, "A rival found 3 errors in your answer. Find and fix them before they do.", goes out with the drone's role, slice, topic, and previous answer. The new citations are checked by the Warden. Sources and evidence are replaced only when at least one new citation verifies. A failed re-check leaves the old answer in place.

**Coroner.** Every fired, starved, aged, or extinct drone is autopsied, including drones that were born in an earlier generation. The cause comes from a fixed list: hallucination, unsupported, glazing, off-task, shallow, timeout, outcompeted, old age, extinction, starvation. Evidence is the reality-checker note, the Warden drop, and the score. Implicated genes lose 0.15 of fitness before the next breed. Routine causes stay on the cheap drone model; the record says so. The file is `brood-runs/<id>/autopsies.json`. The Evolution Log and `swarm stats` print a breakdown. The lifespan-1 extinction run above buried all 8 fired drones: 2 hallucination, 1 extinction, 2 old-age, 3 outcompeted.

## How a run moves

1. Frame. Done predicate, shape, selection rule.
2. Fan out. Concurrent drones. Every brief stands alone.
3. Aggregate. No evidence, respawn once, then a gap.
4. Breed. Next generation gets the winning prompts, mutated, plus why the fired agents failed. A prompt is promoted only when its verification score beats the parent by 5. Size and growth are capped, and key lines in the parent prompt stay.
5. Report. Result table, grafts, gaps, Evolution Log.

## HIVEMIND.md

The fixed layer. Injected verbatim as the first block of every system prompt: Scout, Broodmother, Drones, Wardens, Assayer, Hypemen, Scribe. It opens with "We are the swarm." and carries the guardrails.

It sits in front of the Hivespeak codebook so the cached prefix stays stable. Evolution does not edit it. Override with `--hivemind path` or `"hivemind"` in `swarm.config.json`. A `HIVEMIND.md` in the working directory is used when you do not pass a path.

## Hivespeak

Agent-to-agent text is terse `key: value` lines with `PASS`, `ISSUES`, or `BLOCKED`. A codebook maps repeated phrases to short ASCII codes that are one token in `cl100k_base` (`js-tiktoken`) and cheaper than the phrase. Codes that fail that test are rejected. The codebook is the second block of the system prompt, identical for every agent in the run, so provider prompt caching can treat it as free after the first call.

`--hivespeak on` is the default. `--hivespeak off` leaves the terse lines in plain words. The Scribe still writes English. `swarm hivespeak decode <file>` expands a `run.json` or a text log.

Each run writes `brood-runs/<id>/hivespeak.json`, the next generation, adding codes that paid for themselves and not deleting the seed. `swarm hivespeak evolve brood-runs` mines every `run.json`, adds winners, prunes codes that never appeared, and writes `./hivespeak.json`. It does not touch `HIVEMIND.md`.

Measured on a mock 12-agent research run (`npm run bench:hivespeak`, tokenizer `cl100k_base`, codebook prefix counted once, model-bound messages only):

| | tokens |
| --- | ---: |
| plain messages | 1422 |
| Hivespeak wires | 948 |
| codebook prefix, once | 218 |
| net saved | 256 |
| **savings** | **18.0%** |

That number is from that run. A bigger swarm amortizes the same prefix. Other tokenizers will differ. Re-run the bench instead of trusting this paragraph after you change the codebook.

## Guardrails

- Tool execution stays inside `brood-runs/<id>/sandbox`. The process does not write outside the run directory. `--workdir` chooses where `brood-runs/` lives.
- The shell jail is a locked cwd, a stripped environment (no API keys in the child), and a denylist (`curl`, `wget`, `git push`, publish, `sudo`). It is not a container. Use Docker if the prompts are hostile.
- No bypassing auth, paywalls, or captchas. A 401, a login wall, or a captcha page is dropped.
- No credential harvesting.
- No sending messages, posting, or purchasing.
- Caps and the budget always apply. `--no-limits` raises them and leaves the kill switch armed.

## Slash commands

Drop-in files, already in this repo:

| Host | Command | Skill |
| --- | --- | --- |
| Claude Code | `.claude/commands/swarm.md` | `.claude/skills/swarm/SKILL.md` |
| Cursor | `.cursor/commands/swarm.md` | `.cursor/skills/swarm/SKILL.md` |
| OpenCode | `.opencode/commands/swarm.md` | `.opencode/skills/swarm/SKILL.md` |

Open the repo in that host and `/swarm 100 best indie roguelike mechanics` fans out on the host's native subagent tool. If the `swarm` CLI is installed, the command uses it for `--dry-run`, `--resume`, and the file report with HTTP citation checks.

To install for every project, copy the skill directory into the host's user skills folder (`~/.claude/skills/swarm`, `~/.cursor/skills/swarm`, or `~/.config/opencode` for OpenCode commands).

## Sample Evolution Log

The mock provider still fires a drone on purpose. A 12-agent research run left that drone's dream probe at 0 against a surviving median of 65, so it was not redeemed. The same shape with `--lifespan 1 --extinction --extinct-stagnant 1 --islands 2 --rivals 2` had a surviving median of 0. Two probes scored 75 and 65 and came back redeemed. All 8 fired drones were autopsied.

```
## Evolution Log

| When | Kind | Agent | Detail |
| --- | --- | --- | --- |
| … | dream | … | probe 0 vs median 65 |
| … | dream | … | probe 75 vs median 0 |
| … | rebirth | … | redeemed 75 > median 0 |
```

## Develop

```bash
npm test
npm run bench:hivespeak
```

Tests cover caps, the scheduler, firing and selection, Warden URL checks (mocked network), Hivespeak round-trip and code rejection, prompt guards, an end-to-end mock run, and the v1.3 regressions: a 6-agent run that breeds for 3 generations, Codex stderr with no provider swap, a psyop that keeps sources when the Warden rejects the re-check, and SwarmBench's hidden code test. CI runs the suite on Ubuntu and Windows.

## Known gaps

- The shell boundary is a cwd and a denylist, not a syscall sandbox. Commands run as a program plus arguments, with no `sh` or `cmd.exe` in between.
- "The page supports the claim" is lexical overlap, not an entailment model.
- The held-out promotion check is the verification score (warden-verified sources and a green command) against the parent, with a margin of 5. It is not a statistical holdout split.
- Prompt growth is capped in characters.
- Hivespeak is validated on `cl100k_base`. A model with a different tokenizer can split a code that this one keeps whole.
- Hypeman rage text is a fixed ladder. The decision to fire is measured (timeout, repeat, empty evidence, low score).
- Dollar figures are a blended sticker price, not an invoice.
- No live dashboard. That is the point. The artifact is the report and `swarm-stats.html`.
- Codex was not installed in the environment that measured this tree, so the provider and SwarmBench's Codex arm were not run against a ChatGPT account. The mock table above is the measurement.
- The emotion genes are prompting flavor. They do not lift the HIVEMIND guardrails.
- Routine autopsies use the cause taxonomy instead of a second model call when the provider is mock. A live provider still tags routine deaths for the cheap drone model.
- Mass extinction does nothing until `--extinction`.
