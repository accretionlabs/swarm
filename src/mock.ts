import type { FetchLike } from "./warden.js";
import type { LLM } from "./provider.js";
import type { SearchHit } from "./search.js";

interface Page {
  body: string;
  claims: [string, string];
}

const LIBRARY: Record<string, Page> = {
  "prior-art": {
    body: "Rogue from 1980 introduced permadeath and procedural rooms. Spelunky revived the form for indie developers in 2008.",
    claims: [
      "Rogue from 1980 introduced permadeath and procedural rooms.",
      "Spelunky revived the form for indie developers in 2008.",
    ],
  },
  mechanisms: {
    body: "Hades uses a hub between runs. Dead Cells ties biomes to persistent upgrades.",
    claims: [
      "Hades uses a hub between runs.",
      "Dead Cells ties biomes to persistent upgrades.",
    ],
  },
  "attempt-a": {
    body: "The smallest design keeps state in one object and one function. A second design splits input from the tick.",
    claims: [
      "The smallest design keeps state in one object and one function.",
      "A second design splits input from the tick.",
    ],
  },
  "canonical-links": {
    body: "The canonical reference is the original source page with a stable URL. A second reference is the project repository.",
    claims: [
      "The canonical reference is the original source page with a stable URL.",
      "A second reference is the project repository.",
    ],
  },
  inversions: {
    body: "Invert the punishment loop so failure still pays a currency. A second inversion removes the map fog.",
    claims: [
      "Invert the punishment loop so failure still pays a currency.",
      "A second inversion removes the map fog.",
    ],
  },
};

export function pageFor(slice: string): Page {
  const known = LIBRARY[slice];
  if (known) return known;
  const c1 = `Concrete evidence for ${slice} with a source and a limit.`;
  const c2 = `A second finding on ${slice} names the tradeoff and the boundary.`;
  return { body: `${c1} ${c2}`, claims: [c1, c2] };
}

export function createMockFetch(): FetchLike {
  return async (url: string) => {
    if (url.includes("paywall")) {
      return {
        ok: true,
        status: 200,
        url,
        text: async () => "Please sign in to continue. captcha.",
      };
    }
    if (url.includes("missing") || url.includes("does-not-exist")) {
      return { ok: false, status: 404, url, text: async () => "not found" };
    }
    const slice = decodeURIComponent(url.split("/").filter(Boolean).pop() ?? "general");
    const page = pageFor(slice);
    return { ok: true, status: 200, url, text: async () => page.body };
  };
}

export function mockSearch(query: string): SearchHit[] {
  const parts = query.trim().split(/\s+/);
  const slice = parts[parts.length - 1] || "general";
  const page = pageFor(slice);
  return [
    {
      url: `https://example.com/${encodeURIComponent(slice)}`,
      title: slice,
      snippet: page.body.slice(0, 220),
    },
  ];
}

function payloadFor(user: string): string {
  const role = /ROLE: (\w+)/.exec(user)?.[1] ?? "drone";
  const slice = /SLICE: ([^\n]+)/.exec(user)?.[1]?.trim() ?? "general";
  if (role === "interrogator") {
    return JSON.stringify({
      objective: /TOPIC: ([^\n]+)/.exec(user)?.[1]?.trim() ?? "the goal",
      finishLine: "Each slice names one finding and one limit.",
      checks: ["A Warden can open the source, or the slice is an explicit gap."],
      outOfScope: ["Auth walls, paywalls, and captchas."],
      assumptions: ["Done is a verified finding or an explicit gap."],
      questions: [],
    });
  }
  if (role === "scout") {
    return JSON.stringify({
      mode: /MODE_HINT: (\w+)/.exec(user)?.[1] ?? "research",
      slices: [],
      notes: "Scout looked, then kept the heuristic roster. No human questions.",
    });
  }
  if (role === "assayer") {
    return JSON.stringify({ notes: "Rubric agrees with the local ranking." });
  }
  if (user.includes("DRAMA: fire-me")) {
    return JSON.stringify({
      verdict: "BLOCKED",
      summary: "I don't know",
      evidence: [],
      sources: [],
    });
  }
  if (role === "drone" && /MODE: code/.test(user) && /ok\.js|prints ok/i.test(user)) {
    if (/TOOL write/.test(user) && !/TOOL exec/.test(user)) {
      return JSON.stringify({ tool: "exec", command: "node ok.js" });
    }
    if (!/TOOL /.test(user)) {
      return JSON.stringify({ tool: "write", path: "ok.js", content: "process.stdout.write('ok')\n" });
    }
    return JSON.stringify({
      verdict: "PASS",
      summary: "ok.js prints ok",
      evidence: ["node ok.js exited 0"],
      sources: [],
    });
  }
  const page = pageFor(slice);
  const rich = user.includes("SEED: winner");
  const claims = rich ? [page.claims[0], page.claims[1]] : [page.claims[0]];
  const sources = claims.map((claim) => ({
    url: `https://example.com/${encodeURIComponent(slice)}`,
    claim,
  }));
  if (slice === "numbers") {
    sources.push({
      url: "https://example.com/paywall",
      claim: "The average clear time is forty minutes exactly.",
    });
  }
  return JSON.stringify({
    verdict: "PASS",
    summary: claims[0],
    evidence: claims,
    sources,
  });
}

export function createMockLlm(): LLM {
  return {
    id: "mock",
    async complete(req) {
      const text = payloadFor(req.user);
      const tokens = Math.ceil((req.system.length + req.user.length + text.length) / 4);
      return { text, tokens, usd: 0 };
    },
  };
}
