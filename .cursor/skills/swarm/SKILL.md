---
name: swarm
description: "Fan out a recursive Swarm. Use for /swarm, /swarm 100 <topic>, rage-prompting a swarm, or breeding agents until the done predicate holds."
disable-model-invocation: true
---

# Swarm

We are the swarm.

Fire the useless. Breed the winners.

`/swarm <count> <topic>`

Examples: `/swarm 100 best indie roguelike mechanics`, `/swarm 30 how the 2008 financial crisis started`.

The count is the live agent cap for each generation. Everything after it is the topic. Do not ask the user a follow-up. Once the swarm starts, it finishes: re-plan, swap approach, fire what is useless, and ship the best verified result plus an honest gaps list.

Run the bundled engine when it can score, breed, and keep stats. Look for the CLI in this order: `swarm` on PATH, then `node dist/cli.js` in the plugin root (the directory that contains `.cursor-plugin/plugin.json`). If a model key is set, or `swarm doctor` says the Codex CLI is logged in, run that engine (`--provider codex` when the login is what you have). It owns scoring, the gene pool, and `swarm stats`. If no key and no Codex login, fan out below with the Task tool (`generalPurpose`, parallel, one message). Do not stop to ask which.

## Frame

1. State the done predicate before spawning anyone.
2. Pick the mode: `research` (cited report), `refs` (URLs that resolve), `code` (parallel attempts, prove with a command), `ideas` (brainstorm and rank). Infer it when the user did not name one.
3. Declare the selection rule: `first-pass`, `rank-all`, or `best-of`. Code defaults to `best-of`.
4. Declare the shape: partition into slices, race the same brief, or mix both.

## Roster

Castes, in our names:

- **Scout** frames the topic and names the slices.
- **Broodmother** owns a slice and may spawn a sub-swarm. A winning drone can be promoted into one when depth remains.
- **Drone** does one slice and returns a distill, not a dump.
- **Warden** checks facts and sources. Use a different model than the drone it reviews.
- **Assayer** scores, picks the base, grafts the strongest verified lines from the losers.
- **Hypeman** watches for stalls, repeated output, empty evidence, and low scores. Escalate NUDGE, then RAGE, then FIRE. Respawn a fired drone once. If it is still useless, record a gap.
- **Scribe** writes the final report from verified material only.

Stay inside the count, and inside a depth cap (default 3). Hold back room for one respawn and one promotion. Never loop forever.

The fixed identity is `HIVEMIND.md` (it opens with "We are the swarm."). Do not rewrite it. Roles, strategies, and the Hivespeak codebook may evolve. When breeding, include why fired agents failed, and only promote a prompt that beats its parent on verified evidence.

## Fan out

Spawn the drones concurrently with the Task tool. Every brief stands alone: the goal, the slice, how to verify, and the report shape. Each worker returns `PASS`, `ISSUES`, or `BLOCKED` with evidence. If a worker drops, continue with N-1 and log the dropout.

A drone that is winning and still has depth left may be promoted: spawn a new generalPurpose subagent as its broodmother and give that one a narrower slice.

## Aggregate

Drop a result that has no evidence. Respawn it once. After the second miss, record a gap. A gap is not a pass. Nothing unverified reaches the final report. Cited URLs have to resolve and support the claim. Do not invent citations. Do not bypass auth, paywalls, or captchas.

## Report

Return one report: result table, one line per issue, gaps, the selection rule, and a **Firing Log** (who got nudged, raged, fired, respawned, promoted). When you can write files, also write `./brood-runs/<timestamp>/report.md` and `run.json`.

## Guardrails

- Stay in the run's working directory. Do not touch anything outside it.
- No credential harvesting.
- No sending messages, posting, or purchasing on the user's behalf.
- Caps always apply. A request for "no limits" still needs a runaway stop.
