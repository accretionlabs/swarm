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

  const firings = state.firings.length
    ? state.firings
        .map((f) => `| ${f.at} | ${f.agentId} | ${f.slice} | ${f.tier} | ${f.action} | ${f.reason.replace(/\|/g, "/")} |`)
        .join("\n")
    : "| — | — | — | — | — | nobody fired |";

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

## Firing Log

| When | Agent | Slice | Tier | Action | Reason |
| --- | --- | --- | --- | --- | --- |
${firings}

## Promotions

${promotions}

## Verified sources

${sources}

Unverified citations are not sources. They are listed as dropped.

## Dropped citations

${droppedMd}

## Gaps

A gap is not a pass.

${gaps}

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
