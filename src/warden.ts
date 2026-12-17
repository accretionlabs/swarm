export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal }): Promise<{
    ok: boolean;
    status: number;
    url?: string;
    text: () => Promise<string>;
  }>;
}

export interface Citation {
  url: string;
  claim: string;
}

export interface CitationVerdict {
  url: string;
  claim: string;
  verified: boolean;
  reason: string;
}

const BLOCK_RE = /captcha|access denied|sign in to continue|subscribe to continue|enable javascript to continue|paywall/i;

/**
 * Lexical support, not a trained entailment model.
 * shortcut: a citation survives when enough content words from the claim show up in the fetched body.
 */
/** The claimed sentence, or a quoted span, has to show up in the fetched page. */
export function claimAppears(claim: string, body: string): boolean {
  const hay = body.toLowerCase().replace(/\s+/g, " ");
  const needle = claim.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.?!]+$/g, "");
  if (needle.length >= 12 && hay.includes(needle)) return true;
  return [...claim.matchAll(/"([^"]{8,})"/g)].some((match) => hay.includes(match[1]!.toLowerCase()));
}

export function lexicalSupport(claim: string, body: string): boolean {
  const words = claim.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
  const unique = [...new Set(words)];
  if (unique.length === 0) return false;
  const hay = body.toLowerCase();
  const hits = unique.filter((w) => hay.includes(w));
  const ratio = hits.length / unique.length;
  return hits.length >= 2 && ratio >= 0.34;
}

export function looksBlocked(status: number, body: string, finalUrl: string): string | null {
  if (status === 401 || status === 403) return `HTTP ${status}; auth wall, not bypassed`;
  if (status === 402 || status === 429) return `HTTP ${status}; not bypassed`;
  const url = finalUrl.toLowerCase();
  if (/\/(login|signin|sign-in|subscribe|checkout)\b/.test(url)) return "redirected to a login or paywall; not bypassed";
  if (BLOCK_RE.test(body) && body.length < 800) return "page looks like a captcha or paywall; not bypassed";
  return null;
}

export async function verifyCitation(citation: Citation, fetchImpl: FetchLike, timeoutMs = 10_000): Promise<CitationVerdict> {
  const { url, claim } = citation;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, claim, verified: false, reason: "not a URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { url, claim, verified: false, reason: `refusing scheme ${parsed.protocol}` };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { "user-agent": "Swarm/0.1 (citation check; not a browser bypass)" },
      signal: ctrl.signal,
    });
    const status = res.status;
    if (status === 401 || status === 403) {
      return { url, claim, verified: false, reason: `HTTP ${status}; auth wall, not bypassed` };
    }
    if (status === 402 || status === 429) {
      return { url, claim, verified: false, reason: `HTTP ${status}; not bypassed` };
    }
    if (status < 200 || status >= 400) {
      return { url, claim, verified: false, reason: `HTTP ${status}; citation does not resolve` };
    }
    const raw = await res.text();
    const body = raw.slice(0, 200_000);
    const finalUrl = res.url || url;
    const blocked = looksBlocked(status, body, finalUrl);
    const appears = claimAppears(claim, body);
    const words = lexicalSupport(claim, body);
    if (blocked && !(appears && words)) {
      return { url, claim, verified: false, reason: blocked };
    }
    if (!words) {
      return { url, claim, verified: false, reason: "resolved but the page does not support the claim" };
    }
    if (!appears) {
      return { url, claim, verified: false, reason: "resolved but the claimed text is not in the page" };
    }
    return { url, claim, verified: true, reason: `HTTP ${status}; claim words found in the page` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { url, claim, verified: false, reason: `fetch failed: ${message}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyAll(citations: Citation[], fetchImpl: FetchLike): Promise<CitationVerdict[]> {
  const out: CitationVerdict[] = [];
  for (const c of citations) {
    out.push(await verifyCitation(c, fetchImpl));
  }
  return out;
}
