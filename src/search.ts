export interface SearchHit {
  url: string;
  title?: string;
  snippet?: string;
}

export interface SearchOutcome {
  provider: string;
  hits: SearchHit[];
  error?: string;
}

type FetchFn = typeof fetch;

function hitsFrom(items: unknown, pick: (row: Record<string, unknown>) => SearchHit | null): SearchHit[] {
  if (!Array.isArray(items)) return [];
  const out: SearchHit[] = [];
  for (const row of items) {
    if (!row || typeof row !== "object") continue;
    const hit = pick(row as Record<string, unknown>);
    if (hit?.url?.startsWith("http")) out.push(hit);
  }
  return out.slice(0, 6);
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 200) };
  }
}

/**
 * First configured search key wins: Tavily, Brave, Exa, Serper.
 * No key is a clear error, not a made-up citation list.
 */
export async function searchWeb(query: string, env: NodeJS.ProcessEnv, fetchImpl: FetchFn = fetch): Promise<SearchOutcome> {
  const q = query.slice(0, 400);
  try {
    if (env.TAVILY_API_KEY) {
      const res = await fetchImpl("https://api.tavily.com/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ api_key: env.TAVILY_API_KEY, query: q, max_results: 5 }),
        signal: AbortSignal.timeout(20_000),
      });
      const body = (await readJson(res)) as { results?: unknown };
      if (!res.ok) return { provider: "tavily", hits: [], error: `Tavily HTTP ${res.status}` };
      return {
        provider: "tavily",
        hits: hitsFrom(body.results, (row) => ({
          url: String(row.url ?? ""),
          title: row.title ? String(row.title) : undefined,
          snippet: row.content ? String(row.content).slice(0, 400) : undefined,
        })),
      };
    }
    if (env.BRAVE_API_KEY) {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=5`;
      const res = await fetchImpl(url, {
        headers: { "X-Subscription-Token": env.BRAVE_API_KEY, accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      const body = (await readJson(res)) as { web?: { results?: unknown } };
      if (!res.ok) return { provider: "brave", hits: [], error: `Brave HTTP ${res.status}` };
      return {
        provider: "brave",
        hits: hitsFrom(body.web?.results, (row) => ({
          url: String(row.url ?? ""),
          title: row.title ? String(row.title) : undefined,
          snippet: row.description ? String(row.description).slice(0, 400) : undefined,
        })),
      };
    }
    if (env.EXA_API_KEY) {
      const res = await fetchImpl("https://api.exa.ai/search", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": env.EXA_API_KEY },
        body: JSON.stringify({ query: q, numResults: 5, contents: { text: { maxCharacters: 400 } } }),
        signal: AbortSignal.timeout(20_000),
      });
      const body = (await readJson(res)) as { results?: unknown };
      if (!res.ok) return { provider: "exa", hits: [], error: `Exa HTTP ${res.status}` };
      return {
        provider: "exa",
        hits: hitsFrom(body.results, (row) => ({
          url: String(row.url ?? ""),
          title: row.title ? String(row.title) : undefined,
          snippet: row.text ? String(row.text).slice(0, 400) : undefined,
        })),
      };
    }
    if (env.SERPER_API_KEY) {
      const res = await fetchImpl("https://google.serper.dev/search", {
        method: "POST",
        headers: { "content-type": "application/json", "X-API-KEY": env.SERPER_API_KEY },
        body: JSON.stringify({ q, num: 5 }),
        signal: AbortSignal.timeout(20_000),
      });
      const body = (await readJson(res)) as { organic?: unknown };
      if (!res.ok) return { provider: "serper", hits: [], error: `Serper HTTP ${res.status}` };
      return {
        provider: "serper",
        hits: hitsFrom(body.organic, (row) => ({
          url: String(row.link ?? ""),
          title: row.title ? String(row.title) : undefined,
          snippet: row.snippet ? String(row.snippet).slice(0, 400) : undefined,
        })),
      };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { provider: "search", hits: [], error: message };
  }
  return {
    provider: "none",
    hits: [],
    error:
      "No search API key. Set TAVILY_API_KEY, BRAVE_API_KEY, EXA_API_KEY, or SERPER_API_KEY. OpenRouter drones can fall back to a :online model. Do not invent URLs.",
  };
}
