import { SLICE_BANK } from "./frame.js";
import type { Caste, Mode, PlannedNode, RosterPlan } from "./types.js";

export interface PlanInput {
  agents: number;
  depth: number;
  mode: Mode;
  generations?: number;
  slices?: string[];
}

function makeIdFactory(): (prefix: string) => string {
  let seq = 0;
  return (prefix: string) => {
    seq += 1;
    return `${prefix}-${String(seq).padStart(3, "0")}`;
  };
}

/**
 * Build a roster that sums to `agents`, holding back ~20% headroom for
 * respawn, promotion, and one replan. Dry-run and the live scout share this.
 */
export function planRoster(input: PlanInput): RosterPlan {
  const requested = Math.max(4, Math.floor(input.agents));
  const nodes: PlannedNode[] = [];
  const nid = makeIdFactory();
  const push = (
    caste: Caste,
    parentId: string | null,
    depth: number,
    slice: string,
    modelRole: PlannedNode["modelRole"],
  ): PlannedNode => {
    const node: PlannedNode = { id: nid(caste.slice(0, 1)), caste, parentId, depth, slice, modelRole };
    nodes.push(node);
    return node;
  };

  const scout = push("scout", null, 0, "frame", "strong");
  push("hypeman", scout.id, 0, "watch", "local");
  push("assayer", scout.id, 0, "judge", "strong");
  push("scribe", scout.id, 0, "report", "local");

  const wardenTarget = requested >= 8 ? Math.max(1, Math.min(4, Math.floor(requested / 12))) : requested >= 6 ? 1 : 0;
  let wardens = 0;
  for (let i = 0; i < wardenTarget && nodes.length < requested - 2; i++) {
    push("warden", scout.id, 1, `review-${i + 1}`, "warden");
    wardens += 1;
  }

  const room = Math.max(0, requested - nodes.length);
  // Later generations, respawns, and promotions spend the reserve.
  const reserveRatio = (input.generations ?? 1) > 1 ? 0.4 : 0.2;
  let reserved = Math.floor(requested * reserveRatio);
  const minDrones = Math.min(2, room);
  if (reserved > room - minDrones) reserved = Math.max(0, room - minDrones);
  const budget = nodes.length + (room - reserved);

  const slices = input.slices?.length ? input.slices : SLICE_BANK[input.mode];
  let sliceCursor = 0;
  const nextSlice = () => {
    const s = slices[sliceCursor % slices.length]!;
    sliceCursor += 1;
    return s;
  };

  const workerBudget = Math.max(0, budget - nodes.length);
  const maxDepth = Math.max(1, input.depth);

  // One nesting level when we have room: a broodmother owns the rest.
  // Deeper caps are for promotions and replans, not an infinite tree up front.
  if (maxDepth >= 2 && workerBudget >= 4) {
    const groups = Math.min(6, Math.max(1, Math.floor(workerBudget / 5)));
    let remaining = workerBudget;
    for (let g = 0; g < groups && remaining > 0; g++) {
      const groupsLeft = groups - g;
      const take = Math.max(1, Math.ceil(remaining / groupsLeft));
      remaining -= take;
      if (take === 1 || maxDepth < 2) {
        push("drone", scout.id, 1, nextSlice(), "drone");
        continue;
      }
      const bm = push("broodmother", scout.id, 1, nextSlice(), "local");
      for (let c = 0; c < take - 1; c++) {
        push("drone", bm.id, 2, nextSlice(), "drone");
      }
    }
  } else {
    for (let i = 0; i < workerBudget; i++) {
      push("drone", scout.id, 1, nextSlice(), "drone");
    }
  }

  // If rounding left us short of the planned budget, top up with drones.
  while (nodes.length < budget) {
    push("drone", scout.id, 1, nextSlice(), "drone");
  }

  // Never exceed the requested cap. Headroom is what we did not plan.
  while (nodes.length > requested) nodes.pop();

  const planned = nodes.length;
  const actualHeadroom = Math.max(0, requested - planned);
  const generations = input.generations ?? 1;
  const drones = nodes.filter((n) => n.caste === "drone").length;
  const calls = Math.ceil(
    1 + drones * 1.5 * generations + Math.max(1, wardens) * Math.ceil(drones * 0.5) * generations + generations + 1,
  );
  // shortcut: blended sticker price, not an invoice. Mini-class ~$0.40/M, strong ~$8/M, ~1.5k tokens/call.
  const usdLow = (calls * 1500 * 0.4) / 1_000_000;
  const usdHigh = (calls * 1500 * 8) / 1_000_000;

  return {
    nodes,
    requested,
    planned,
    headroom: actualHeadroom,
    estimates: {
      calls,
      usdLow,
      usdHigh,
      note: "Rough blend. Real spend depends on the models and how many rage-retries fire.",
    },
  };
}

export function formatTree(nodes: PlannedNode[]): string {
  const byParent = new Map<string | null, PlannedNode[]>();
  for (const n of nodes) {
    const key = n.parentId;
    const list = byParent.get(key) ?? [];
    list.push(n);
    byParent.set(key, list);
  }
  const lines: string[] = [];
  const walk = (parent: string | null, prefix: string) => {
    const kids = byParent.get(parent) ?? [];
    kids.forEach((kid, i) => {
      const last = i === kids.length - 1;
      const branch = parent === null && kids.length === 1 ? "" : last ? "└─ " : "├─ ";
      const pad = parent === null ? "" : prefix + branch;
      lines.push(`${pad}${kid.caste} ${kid.id} [${kid.slice}] d${kid.depth}`);
      const nextPad = parent === null ? "" : prefix + (last ? "   " : "│  ");
      walk(kid.id, nextPad);
    });
  };
  walk(null, "");
  return lines.join("\n");
}

export function formatDryRun(topic: string, mode: Mode, plan: RosterPlan, extra: string[]): string {
  const lines = [
    ...extra,
    `topic: ${topic}`,
    `mode: ${mode}`,
    `requested: ${plan.requested}   planned: ${plan.planned}   headroom: ${plan.headroom} (respawn / promotion / replan)`,
    "",
    "TREE",
    formatTree(plan.nodes),
    "",
    `estimated calls: ${plan.estimates.calls}`,
    `estimated cost: $${plan.estimates.usdLow.toFixed(2)} – $${plan.estimates.usdHigh.toFixed(2)}`,
    plan.estimates.note,
    "",
    "DRY RUN. No models called. No keys read.",
  ];
  return lines.join("\n");
}
