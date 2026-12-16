import { spawn } from "node:child_process";
import { countTokens } from "./tokenize.js";
import type { LLM, LLMRequest, LLMResponse } from "./provider.js";

export interface CodexRun {
  code: number;
  stdout: string;
  stderr: string;
}

export type CodexRunner = (prompt: string) => Promise<CodexRun>;

export function isRateLimit(text: string): boolean {
  return /rate limit|too many requests|\b429\b|usage limit|overloaded/i.test(text);
}

export function createLimiter(limit: number) {
  const cap = Math.max(1, limit);
  let active = 0;
  const waiters: (() => void)[] = [];
  const acquire = (): Promise<void> => {
    if (active < cap) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiters.push(resolve));
  };
  const release = () => {
    const next = waiters.shift();
    if (next) next();
    else active -= 1;
  };
  return {
    get active() {
      return active;
    },
    async run<T>(fn: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
  };
}

/** Final answer is stdout. Progress stays on stderr and is not returned. */
export function parseCodexOutput(run: CodexRun): string {
  const out = run.stdout.trim();
  if (out) return out;
  const lines = run.stderr
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^codex\b/i.test(l));
  return lines.at(-1) ?? "";
}

export function createCodexProvider(opts: {
  concurrency?: number;
  runner?: CodexRunner;
  bin?: string;
  sleep?: (ms: number) => Promise<void>;
}): LLM {
  const limiter = createLimiter(opts.concurrency ?? 2);
  const runner = opts.runner ?? ((prompt) => execCodex(opts.bin ?? "codex", prompt));
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  return {
    id: "codex",
    async complete(req: LLMRequest): Promise<LLMResponse> {
      const prompt = `${req.system}\n\n${req.user}`;
      return limiter.run(async () => {
        let wait = 400;
        let last = "";
        for (let attempt = 0; attempt < 4; attempt++) {
          const run = await runner(prompt);
          last = `${run.stdout}\n${run.stderr}`;
          if (isRateLimit(last)) {
            await sleep(wait);
            wait *= 2;
            continue;
          }
          if (run.code !== 0 && !run.stdout.trim()) {
            throw new Error(`codex exec exited ${run.code}`);
          }
          const text = parseCodexOutput(run);
          const tokens = countTokens(prompt) + countTokens(text);
          return { text, tokens, usd: 0 };
        }
        throw new Error("codex rate limit: gave up after backoff");
      });
    },
  };
}

export function execCodex(bin: string, prompt: string): Promise<CodexRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["exec", "--ephemeral", "--sandbox", "workspace-write", "Follow the task on stdin. Reply with the final answer only."], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.end(prompt);
    let stdout = "";
    let stderr = "";
    const cap = 200_000;
    child.stdout.on("data", (buf: Buffer) => {
      if (stdout.length < cap) stdout += buf.toString("utf8");
    });
    child.stderr.on("data", (buf: Buffer) => {
      if (stderr.length < cap) stderr += buf.toString("utf8");
    });
    child.on("error", (err) => reject(err));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export interface CodexDoctor {
  installed: boolean;
  loggedIn: "yes" | "no" | "unknown";
}

/** Never returns command output. Status words only. */
export function codexDoctor(probe: {
  which: () => string | null;
  login: () => { ok: boolean; loggedIn: boolean };
}): CodexDoctor {
  const bin = probe.which();
  if (!bin) return { installed: false, loggedIn: "unknown" };
  try {
    const status = probe.login();
    if (!status.ok) return { installed: true, loggedIn: "unknown" };
    return { installed: true, loggedIn: status.loggedIn ? "yes" : "no" };
  } catch {
    return { installed: true, loggedIn: "unknown" };
  }
}
