import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { countTokens, TOKENIZER } from "./tokenize.js";

export interface HiveCode {
  code: string;
  phrase: string;
}

export interface Codebook {
  version: 1;
  generation: number;
  encoding: string;
  codes: HiveCode[];
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLED_CODEBOOK = path.resolve(HERE, "..", "hivespeak.json");
export const BUNDLED_HIVEMIND = path.resolve(HERE, "..", "HIVEMIND.md");

let seedCache: Codebook | null = null;

export function loadCodebook(cwd: string, explicit?: string): Codebook {
  const file = explicit
    ? path.resolve(cwd, explicit)
    : existsSync(path.join(cwd, "hivespeak.json"))
      ? path.join(cwd, "hivespeak.json")
      : BUNDLED_CODEBOOK;
  return parseCodebook(readFileSync(file, "utf8"));
}

export function bundledCodebook(): Codebook {
  if (!seedCache) seedCache = parseCodebook(readFileSync(BUNDLED_CODEBOOK, "utf8"));
  return structuredClone(seedCache);
}

export function parseCodebook(text: string): Codebook {
  const raw = JSON.parse(text) as Codebook;
  if (!raw || !Array.isArray(raw.codes)) throw new Error("hivespeak.json is missing codes");
  return {
    version: 1,
    generation: raw.generation ?? 1,
    encoding: raw.encoding || TOKENIZER,
    codes: raw.codes
      .filter((c) => c && typeof c.code === "string" && typeof c.phrase === "string")
      .map((c) => ({ code: c.code, phrase: c.phrase })),
  };
}

/** Verbatim. Evolution must not rewrite this file. */
export function loadHivemind(cwd: string, explicit?: string): string {
  const file = explicit
    ? path.resolve(cwd, explicit)
    : existsSync(path.join(cwd, "HIVEMIND.md"))
      ? path.join(cwd, "HIVEMIND.md")
      : BUNDLED_HIVEMIND;
  return readFileSync(file, "utf8");
}

export function phraseOf(book: Codebook, code: string, fallback: string): string {
  return book.codes.find((c) => c.code === code)?.phrase ?? fallback;
}

/**
 * Stable across every agent in a run. Sits after HIVEMIND.md and before the role line.
 * Sorted so key order in the file cannot bust the cache.
 */
export function renderPrefix(book: Codebook): string {
  const lines = [...book.codes]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((c) => `${c.code}=${c.phrase}`);
  return [`HIVESPEAK ${book.generation} ${book.encoding}`, ...lines].join("\n");
}

export function assembleSystem(hivemind: string, book: Codebook | null): string {
  const mind = hivemind.endsWith("\n") ? hivemind : `${hivemind}\n`;
  if (!book) {
    return `${mind}\nUse terse key:value lines. Verdicts are PASS, ISSUES, or BLOCKED.\n`;
  }
  return `${mind}\n${renderPrefix(book)}\nReply with key:value lines. Use a Hivespeak code when one exists for the exact phrase. Verdicts are PASS, ISSUES, or BLOCKED.\n`;
}

function escapeReg(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function encode(text: string, book: Codebook): string {
  const phrases = [...book.codes].sort((a, b) => b.phrase.length - a.phrase.length);
  let out = text;
  for (const entry of phrases) {
    if (!entry.phrase) continue;
    out = out.split(entry.phrase).join(entry.code);
  }
  return out;
}

export function decode(text: string, book: Codebook): string {
  const codes = [...book.codes].sort((a, b) => b.code.length - a.code.length);
  let out = text;
  for (const entry of codes) {
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeReg(entry.code)}(?![A-Za-z0-9])`, "g");
    out = out.replace(re, entry.phrase);
  }
  return out;
}

export interface Admit {
  ok: boolean;
  reason: string;
  codeTokens: number;
  phraseTokens: number;
}

/** A code must be one plain ASCII token and strictly cheaper than the phrase. */
export function admit(code: string, phrase: string, tokens: (s: string) => number = countTokens): Admit {
  if (!/^[A-Z][A-Z0-9]{1,4}$/.test(code)) {
    return { ok: false, reason: "code must be 2-5 plain ASCII letters or digits", codeTokens: tokens(code), phraseTokens: tokens(phrase) };
  }
  const codeTokens = tokens(code);
  const phraseTokens = tokens(phrase);
  if (codeTokens !== 1) {
    return { ok: false, reason: `code tokenizes to ${codeTokens}, want 1`, codeTokens, phraseTokens };
  }
  if (!(codeTokens < phraseTokens)) {
    return { ok: false, reason: "code is not cheaper than the phrase", codeTokens, phraseTokens };
  }
  if (new RegExp(`(?<![A-Za-z0-9])${code}(?![A-Za-z0-9])`).test(phrase)) {
    return { ok: false, reason: "phrase already contains the code", codeTokens, phraseTokens };
  }
  return { ok: true, reason: `${phraseTokens} -> 1`, codeTokens, phraseTokens };
}

let singleTokens: string[] | null = null;

function oneTokenCodes(): string[] {
  if (singleTokens) return singleTokens;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const found: string[] = [];
  for (const a of alphabet) {
    for (const b of alphabet) {
      for (const c of alphabet) {
        const code = `${a}${b}${c}`;
        if (countTokens(code) === 1) found.push(code);
      }
    }
  }
  singleTokens = found;
  return found;
}

function countOcc(hay: string, needle: string): number {
  if (!needle) return 0;
  let n = 0;
  let i = 0;
  while (i <= hay.length) {
    const at = hay.indexOf(needle, i);
    if (at < 0) break;
    n += 1;
    i = at + needle.length;
  }
  return n;
}

function mine(texts: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  const bump = (raw: string) => {
    const phrase = raw.trim().replace(/\s+/g, " ");
    if (phrase.length < 16 || phrase.length > 180) return;
    if (/^[A-Z][A-Z0-9]{1,4}$/.test(phrase)) return;
    counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
  };
  for (const text of texts) {
    for (const line of text.split("\n")) bump(line);
    const words = text.split(/\s+/).filter(Boolean);
    for (let size = 4; size <= 8; size++) {
      for (let i = 0; i + size <= words.length; i++) bump(words.slice(i, i + size).join(" "));
    }
  }
  return counts;
}

export interface EvolveOpts {
  prune?: boolean;
  minHits?: number;
}

/**
 * Propose codes from repeated phrases. Does not read or write HIVEMIND.md.
 * prune drops codes that never appear in this corpus. A single run should pass prune: false.
 */
export function evolve(book: Codebook, plains: string[], opts: EvolveOpts = {}): Codebook {
  const minHits = opts.minHits ?? 3;
  const next: Codebook = {
    version: 1,
    generation: book.generation + 1,
    encoding: book.encoding || TOKENIZER,
    codes: book.codes.map((c) => ({ ...c })),
  };
  const wires = plains.map((p) => encode(p, book));
  const used = new Set<string>();
  if (opts.prune) {
    next.codes = next.codes.filter((entry) => {
      const hits = wires.reduce((n, w) => n + countOcc(w, entry.code), 0);
      if (hits > 0) used.add(entry.code);
      return hits > 0;
    });
  }
  const taken = new Set(next.codes.map((c) => c.code));
  const counts = mine(plains);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const pool = oneTokenCodes();
  let cursor = 0;
  for (const [phrase, hits] of ranked) {
    if (hits < minHits) continue;
    if (next.codes.some((c) => c.phrase === phrase)) continue;
    const phraseTokens = countTokens(phrase);
    if (phraseTokens < 3) continue;
    let code = "";
    while (cursor < pool.length) {
      const candidate = pool[cursor]!;
      cursor += 1;
      if (taken.has(candidate)) continue;
      const verdict = admit(candidate, phrase);
      if (!verdict.ok) continue;
      const lineCost = countTokens(`${candidate}=${phrase}\n`);
      const save = (phraseTokens - 1) * hits - lineCost;
      if (save <= 0) continue;
      code = candidate;
      break;
    }
    if (!code) continue;
    next.codes.push({ code, phrase });
    taken.add(code);
    if (next.codes.length > book.codes.length + 12) break;
  }
  next.codes.sort((a, b) => a.code.localeCompare(b.code));
  return next;
}

export interface Savings {
  messages: number;
  plainTokens: number;
  wireTokens: number;
  prefixTokens: number;
  savedTokens: number;
  savingsPct: number;
  encoding: string;
}

/** Prefix counted once. That is the cached block. User messages are the wires. */
export function measureSavings(plains: string[], book: Codebook): Savings {
  const plainTokens = plains.reduce((n, p) => n + countTokens(p), 0);
  const wires = plains.map((p) => encode(p, book));
  const wireTokens = wires.reduce((n, w) => n + countTokens(w), 0);
  const prefixTokens = countTokens(renderPrefix(book));
  const savedTokens = plainTokens - (wireTokens + prefixTokens);
  const savingsPct = plainTokens === 0 ? 0 : (savedTokens / plainTokens) * 100;
  return {
    messages: plains.length,
    plainTokens,
    wireTokens,
    prefixTokens,
    savedTokens,
    savingsPct,
    encoding: book.encoding || TOKENIZER,
  };
}

export function decodeFile(file: string, book: Codebook): string {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".json")) {
    const parsed = JSON.parse(text) as { messages?: { wire?: string; kind?: string; from?: string }[] };
    if (Array.isArray(parsed.messages)) {
      return parsed.messages
        .map((m) => `# ${m.kind ?? "msg"} ${m.from ?? ""}\n${decode(m.wire ?? "", book)}`)
        .join("\n\n");
    }
  }
  return decode(text, book);
}

function walkRunJson(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkRunJson(full, out);
    else if (name === "run.json") out.push(full);
  }
}

export function plainsFromRuns(dir: string, book: Codebook): string[] {
  const files: string[] = [];
  walkRunJson(dir, files);
  const plains: string[] = [];
  for (const file of files) {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { messages?: { wire?: string }[] };
    for (const message of parsed.messages ?? []) {
      if (!message.wire) continue;
      plains.push(decode(message.wire, book));
    }
  }
  return plains;
}

export function writeCodebook(file: string, book: Codebook): void {
  writeFileSync(file, `${JSON.stringify(book, null, 2)}\n`);
}
