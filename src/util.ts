export function distill(text: string, max = 1200): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

export function extractJson(text: string): unknown | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function stamp(ms: number): string {
  return iso(ms).replace(/[:.]/g, "-");
}

export async function pool<T>(n: number, items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const width = Math.max(1, Math.min(n, queue.length));
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (item === undefined) return;
        await fn(item);
      }
    }),
  );
}

export class CapStop extends Error {}

export function isCapStop(err: unknown): boolean {
  return err instanceof CapStop || (err instanceof Error && /cap |wall clock|kill switch|budget cap/.test(err.message));
}

/** Retry a call that threw. Waits double each time. Cap stops are not retried. */
export async function withBackoff<T>(fn: (attempt: number) => Promise<T>, tries = 3, baseMs = 200): Promise<T> {
  let wait = baseMs;
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn(i);
    } catch (err) {
      if (isCapStop(err)) throw err;
      last = err;
      if (i === tries - 1) break;
      await new Promise((r) => setTimeout(r, wait));
      wait *= 2;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export function redact(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***")
    .replace(/(key|token|secret|authorization)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1$2***");
}

export function asStringArray(value: unknown, max = 8): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => distill(v, 300))
    .filter((v) => v.length > 0)
    .slice(0, max);
}
