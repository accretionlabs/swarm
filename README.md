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

Swarm is the ultimate evolving system. The agents evolve: useless ones get fired, winners get promoted and cloned. The prompts evolve: each generation keeps what scored and recombines it, with a short note on why the fired ones died. The language evolves: Hivespeak, a compressed code for agent-to-agent traffic. The identity does not. `HIVEMIND.md` is fixed, so the hive cannot drift away from its own creed.

It is an open-source recursive swarm orchestrator for people who have tokens to burn and a topic they want covered. Research, reference hunting, parallel code attempts, or a ranked pile of ideas. A Scout designs the roster. Broodmothers split the work. Drones distill. Wardens check sources. An Assayer picks a base and grafts. Hypemen escalate, then fire. A Scribe writes the report in English.

Inspired by rage-prompting a pile of agents until the useless ones are gone, and by [poteto's pstack](https://github.com/cursor/plugins/tree/main/pstack/skills) (swarm, arena, interrogate, reframe). The fixed identity file borrows the shape of [Hermes Agent's SOUL.md](https://hermes-agent.nousresearch.com/docs/user-guide/features/personality). No likeness, no voice, no logos.

## THIS BURNS TOKENS ON PURPOSE

Defaults are generous. A 24-agent run with two generations will call models until the caps hit. Set a budget. Read the dry-run estimate before you unleash it. `--no-limits` raises the caps. It does not remove the runaway kill switch (2000 agents, 20,000 calls, $2000, 2 hours).

## Install

Node 20+. No runtime dependencies except `js-tiktoken`, used to check that Hivespeak codes are actually one token.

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

Model keys, first hit wins unless `SWARM_PROVIDER` or `--provider` is set: `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `GOOGLE_API_KEY` or `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`. OpenRouter is the first-class path. Warden model is forced off the drone model when they collide.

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
swarm --hivespeak off --agents 8 "same topic, chatty wires"
swarm --hivemind ./my-hive.md "same topic, your creed"
swarm hivespeak bench
swarm hivespeak decode brood-runs/<id>/run.json
swarm hivespeak evolve brood-runs
```

`/swarm 100 best indie roguelike mechanics` is the same shape: a count, then the topic.

Output lands in `./brood-runs/<timestamp>/report.md` and `run.json`. The report is English. The Firing Log is the part you screenshot. `run.json` holds the tree, scores, firings, promotions, sources, and the Hivespeak wires.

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

Any drone can become a broodmother for its slice, until the depth cap. Headroom in the roster is for respawn, promotion, and one replan. A dropped worker is N-1, logged, not a pass. A gap is not a pass.

## How a run moves

1. Frame. Done predicate, shape, selection rule.
2. Fan out. Concurrent drones. Every brief stands alone.
3. Aggregate. No evidence, respawn once, then a gap.
4. Breed. Next generation gets the winning prompts, mutated, plus why the fired agents failed. A prompt is promoted only when its verification score beats the parent by 5. Size and growth are capped, and key lines in the parent prompt stay.
5. Report. Result table, grafts, gaps, Firing Log.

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

## Sample Firing Log

From `swarm --provider mock --agents 12 --depth 3 --generations 1`. The mock provider fires one drone on purpose so you can see the log without a key.

```
## Firing Log

| When | Agent | Slice | Tier | Action | Reason |
| --- | --- | --- | --- | --- | --- |
| 2026-12-16T23:01:39.569Z | d-010 | primary-sources | 2 | RAGE | low score and no evidence |
| 2026-12-16T23:01:39.570Z | d-010 | primary-sources | 3 | FIRED | repeated output after a warning |
| 2026-12-16T23:01:39.571Z | d-010-r1 | primary-sources | 3 | RESPAWN | replaced d-010 |
| 2026-12-16T23:01:39.573Z | d-010-r1 | primary-sources | 3 | FIRED | score stayed under 30 with no evidence |
```

The same run promoted `d-007` (prior-art, score 90) to a broodmother. With only two slots of headroom left after the respawn, there was no room for a child. Raise `--agents` and the queen spawns one.

## Develop

```bash
npm test
npm run bench:hivespeak
```

Tests cover caps, the scheduler, firing and selection, Warden URL checks (mocked network), Hivespeak round-trip and code rejection, prompt guards, and an end-to-end mock run that writes `report.md` and `run.json` with a firing and a promotion.

## Known gaps

- The shell boundary is a cwd and a denylist, not a syscall sandbox.
- "The page supports the claim" is lexical overlap, not an entailment model.
- The held-out promotion check is the verification score (warden-verified sources and a green command) against the parent, with a margin of 5. It is not a statistical holdout split.
- Prompt growth is capped in characters.
- Hivespeak is validated on `cl100k_base`. A model with a different tokenizer can split a code that this one keeps whole.
- Hypeman rage text is a fixed ladder. The decision to fire is measured (timeout, repeat, empty evidence, low score).
- Dollar figures are a blended sticker price, not an invoice.
- No live dashboard. That is the point. The artifact is the report.
