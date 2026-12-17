import type { AgentNode, RunState } from "./types.js";

function tree(agents: AgentNode[]): string {
  const byParent = new Map<string | null, AgentNode[]>();
  for (const agent of agents) {
    const list = byParent.get(agent.parentId) ?? [];
    list.push(agent);
    byParent.set(agent.parentId, list);
  }
  const lines: string[] = [];
  const walk = (parent: string | null, prefix: string) => {
    const kids = byParent.get(parent) ?? [];
    kids.forEach((kid, i) => {
      const last = i === kids.length - 1;
      const branch = parent === null ? "" : last ? "└─ " : "├─ ";
      const mark = kid.status === "fired" ? " FIRED" : kid.status === "promoted" ? " PROMOTED" : "";
      lines.push(`${prefix}${branch}${kid.caste} ${kid.id} [${kid.slice}] ${kid.status}${mark}`.trimEnd());
      const next = parent === null ? "" : prefix + (last ? "   " : "│  ");
      walk(kid.id, next);
    });
  };
  walk(null, "");
  return lines.join("\n");
}

function evolutionRows(state: RunState): string {
  const rows = [
    ...state.firings.map((f) => `| ${f.at} | ${f.action} | ${f.agentId} | ${f.reason.replace(/\|/g, "/")} |`),
    ...(state.evolution ?? []).map((e) => `| ${e.at} | ${e.kind} | ${e.agentId} | ${e.detail.replace(/\|/g, "/")} |`),
  ];
  return rows.length ? rows.join("\n") : "| — | — | — | nobody fired |";
}

function causeLines(state: RunState): string {
  const gens = [...new Set((state.autopsies ?? []).map((a) => a.generation))];
  return gens
    .map((generation) => {
      const rows = (state.autopsies ?? []).filter((a) => a.generation === generation);
      const counts = new Map<string, number>();
      for (const row of rows) counts.set(row.cause, (counts.get(row.cause) ?? 0) + 1);
      const parts = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([cause, n]) => `${Math.round((100 * n) / rows.length)}% ${cause}`);
      return parts.length ? `Gen ${generation}: ${parts.join(", ")}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

function oneLine(agent: AgentNode): string {
  const text = agent.evidence[0] ?? agent.output ?? "";
  return text.replace(/\|/g, "/").slice(0, 140);
}

export function renderReport(state: RunState): string {
  const verified = state.agents.flatMap((a) =>
    a.sources.filter((s) => s.verified).map((s) => ({ agent: a.id, ...s })),
  );
  const dropped = state.agents.flatMap((a) =>
    a.sources.filter((s) => !s.verified).map((s) => ({ agent: a.id, ...s })),
  );
  const rows = state.agents
    .filter((a) => a.caste === "drone" || a.caste === "broodmother")
    .map(
      (a) =>
        `| ${a.id} | ${a.slice} | ${a.generation} | ${a.verdict ?? "—"} | ${a.score ?? "—"} | ${a.status} | ${oneLine(a)} |`,
    );

  const promotions = state.promotions.length
    ? state.promotions
        .map(
          (p) =>
            `- ${p.fromId} [${p.slice}] score ${p.score} → ${p.toId}${p.childId ? ` spawned ${p.childId}` : ""} — ${p.reason}`,
        )
        .join("\n")
    : "- none";

  const grafts = state.synthesis?.grafts.length
    ? state.synthesis.grafts.map((g) => `- from ${g.fromId}: ${g.text}`).join("\n")
    : "- none";

  const gaps = state.gaps.length
    ? state.gaps.map((g) => `- gen ${g.generation} / ${g.slice}: ${g.reason}`).join("\n")
    : "- none";

  const sources = verified.length
    ? verified.map((s) => `- ${s.url}\n  - ${s.agent}: ${s.claim}\n  - warden: ${s.reason ?? "verified"}`).join("\n")
    : "- none";

  const droppedMd = dropped.length
    ? dropped.map((s) => `- ${s.url} (${s.agent}): ${s.reason ?? "dropped"} — claim: ${s.claim}`).join("\n")
    : "- none";

  const ranked = state.synthesis?.ranked.map((r) => `| ${r.id} | ${r.slice} | ${r.verdict ?? "—"} | ${r.score} |`).join("\n") ?? "";

  return `# Swarm

**We are the swarm.**

Fire the useless. Breed the winners.

| | |
| --- | --- |
| topic | ${state.topic} |
| mode | ${state.mode} |
| selection | ${state.selection} |
| status | ${state.status} |
| shape | ${state.shape} |
| done predicate | ${state.donePredicate} |
| started | ${state.startedAt} |
| finished | ${state.finishedAt ?? "—"} |
| stop | ${state.stoppedReason ?? "—"} |
| finish line | ${state.goal?.finishLine ?? "—"} |
| champion | ${state.championPath ?? "—"} |
| early kills | ${state.earlyKills ?? 0} |
| cache hits | ${state.cacheHits ?? 0} |

## Synthesis

${state.synthesis?.notes ?? "No synthesis."}

Base: ${state.synthesis?.baseId || "—"} (${state.synthesis?.baseSlice || "—"}) score ${state.synthesis?.score ?? "—"} under ${state.selection}.

### Grafts

${grafts}

### Ranking

| Agent | Slice | Verdict | Score |
| --- | --- | --- | --- |
${ranked || "| — | — | — | — |"}

## Result table

| Agent | Slice | Gen | Verdict | Score | Status | One line |
| --- | --- | --- | --- | --- | --- | --- |
${rows.join("\n") || "| — | — | — | — | — | — | — |"}

## Evolution Log

Firings, deaths, rebirths, extinctions, migrations, thefts, and reality-checker finds.

| When | Kind | Agent | Detail |
| --- | --- | --- | --- |
${evolutionRows(state)}

${causeLines(state)}

## Promotions

${promotions}

## Verified sources

${sources}

Unverified citations are not sources. They are listed as dropped.

## Dropped citations

${droppedMd}

## Gaps

A gap is not a pass. An ISSUES slice with findings is marked partial.

${gaps}

## Provider errors

${(state.providerErrors ?? []).length ? (state.providerErrors ?? []).map((line) => `- ${line}`).join("\n") : "- none"}

## Roster

\`\`\`
${tree(state.agents)}
\`\`\`

## Spend

- calls: ${state.spend.calls}
- tokens (estimated or reported): ${state.spend.tokens}
- usd (blended estimate): $${state.spend.usd.toFixed(4)}
- caps: ${state.caps.maxAgents} agents, depth ${state.caps.maxDepth}, $${state.caps.maxUsd}, ${state.caps.maxCalls} calls
- no-limits: ${state.caps.noLimits ? "yes, kill switch still armed" : "no"}
`;
}
