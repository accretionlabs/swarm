import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const DENY =
  /\b(curl|wget|ssh|scp|sftp|nc|ncat|telnet|ftp)\b|\bgit\s+push\b|\b(npm|pnpm|yarn)\s+publish\b|\brm\s+-rf\s+\/|\bsudo\b|\bmkfs\b|\bdd\s+if=/i;

export function resolveInSandbox(root: string, rel: string): string {
  if (rel.includes("\0")) throw new Error("path escapes sandbox");
  const base = path.resolve(root);
  const target = path.resolve(base, rel);
  const relative = path.relative(base, target);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    // A file at the sandbox root is fine. `relative` is "" when target === base.
    if (target !== base && (relative.startsWith("..") || path.isAbsolute(relative))) {
      throw new Error("path escapes sandbox");
    }
  }
  if (target !== base && (relative.startsWith("..") || path.isAbsolute(relative))) {
    throw new Error("path escapes sandbox");
  }
  return target;
}

export async function writeInSandbox(root: string, rel: string, content: string): Promise<string> {
  const target = resolveInSandbox(root, rel);
  if (target === path.resolve(root)) throw new Error("refusing to overwrite the sandbox root");
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
  return target;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Split a command on whitespace, keeping quoted arguments. No shell is involved. */
export function splitCommand(command: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (const ch of command) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) args.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) args.push(current);
  return args;
}

/** Direct argv. cmd.exe and sh both mishandle quotes, so the sandbox does not use them. */
export function sandboxCommand(command: string): { command: string; args: string[] } {
  const parts = splitCommand(command);
  return { command: parts[0] ?? command, args: parts.slice(1) };
}

function childEnv(cwd: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "",
    HOME: cwd,
    TMPDIR: cwd,
    TEMP: cwd,
    TMP: cwd,
    LANG: process.env.LANG ?? "C.UTF-8",
  };
  if (process.platform === "win32") {
    for (const key of ["SystemRoot", "WINDIR", "ComSpec", "COMSPEC", "PATHEXT"]) {
      if (process.env[key]) env[key] = process.env[key];
    }
  }
  return env;
}

/**
 * cwd + stripped env. Not a container.
 * shortcut: the denylist is a regex. Use Docker if the prompts are hostile.
 */
export function execInSandbox(root: string, command: string, timeoutMs = 15_000): Promise<ExecResult> {
  if (DENY.test(command)) {
    return Promise.resolve({ code: 126, stdout: "", stderr: "command refused by swarm guardrail" });
  }
  const cwd = path.resolve(root);
  const shell = sandboxCommand(command);
  return new Promise((resolve) => {
    const child = spawn(shell.command, shell.args, {
      cwd,
      env: childEnv(cwd),
      timeout: timeoutMs,
    });
    let stdout = "";
    let stderr = "";
    const cap = 32_000;
    child.stdout.on("data", (buf: Buffer) => {
      if (stdout.length < cap) stdout += buf.toString("utf8");
    });
    child.stderr.on("data", (buf: Buffer) => {
      if (stderr.length < cap) stderr += buf.toString("utf8");
    });
    child.on("error", (err) => {
      resolve({ code: 127, stdout, stderr: err.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout: stdout.slice(0, cap), stderr: stderr.slice(0, cap) });
    });
  });
}
