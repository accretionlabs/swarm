import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { codexDoctor } from "./codex.js";
import type { ModelMap } from "./provider.js";
import type { Mode, SelectionRule } from "./types.js";

export interface FileConfig {
  provider?: string;
  models?: Partial<ModelMap>;
  caps?: {
    agents?: number;
    depth?: number;
    generations?: number;
    budgetUsd?: number;
    concurrency?: number;
  };
  mode?: Mode;
  selection?: SelectionRule;
  hivemind?: string;
  hivespeak?: "on" | "off";
  wildness?: number;
  codexConcurrency?: number;
  islands?: number;
  rivals?: number;
  lifespan?: number;
  extinction?: boolean;
  extinctChance?: number;
}

export function loadDotEnv(cwd: string): void {
  const file = path.join(cwd, ".env");
  if (!existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Z0-9_]+$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

export function loadConfigFile(cwd: string, explicit?: string): FileConfig {
  const candidates = explicit
    ? [explicit]
    : [path.join(cwd, "swarm.config.json"), path.join(cwd, ".swarmrc.json")];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const parsed = JSON.parse(readFileSync(file, "utf8")) as FileConfig;
    return parsed ?? {};
  }
  return {};
}

export function probeCodex(): { installed: boolean; loggedIn: "yes" | "no" | "unknown" } {
  return codexDoctor({
    which: () => {
      const found = spawnSync("command", ["-v", "codex"], { encoding: "utf8" });
      const line = (found.stdout || "").trim().split("\n")[0] ?? "";
      return found.status === 0 && line ? line : null;
    },
    login: () => {
      const status = spawnSync("codex", ["login", "status"], { encoding: "utf8", timeout: 8_000 });
      const text = `${status.stdout ?? ""}\n${status.stderr ?? ""}`;
      if (status.error || status.status === null) return { ok: false, loggedIn: false };
      const loggedIn = /logged in|signed in|chatgpt/i.test(text) && !/not logged in|signed out/i.test(text);
      return { ok: true, loggedIn };
    },
  });
}

export function doctor(env: NodeJS.ProcessEnv, codex = probeCodex()): string {
  const flag = (name: string) => (env[name] ? "set" : "missing");
  const llm = [
    ["OPENROUTER_API_KEY", flag("OPENROUTER_API_KEY")],
    ["OPENAI_API_KEY", flag("OPENAI_API_KEY")],
    ["GROQ_API_KEY", flag("GROQ_API_KEY")],
    ["GOOGLE_API_KEY", flag("GOOGLE_API_KEY")],
    ["GEMINI_API_KEY", flag("GEMINI_API_KEY")],
    ["ANTHROPIC_API_KEY", flag("ANTHROPIC_API_KEY")],
  ];
  const search = [
    ["TAVILY_API_KEY", flag("TAVILY_API_KEY")],
    ["BRAVE_API_KEY", flag("BRAVE_API_KEY")],
    ["EXA_API_KEY", flag("EXA_API_KEY")],
    ["SERPER_API_KEY", flag("SERPER_API_KEY")],
  ];
  const lines = [
    "Swarm doctor. Values are never printed.",
    "",
    "models:",
    ...llm.map(([k, v]) => `  ${k}: ${v}`),
    "",
    "search:",
    ...search.map(([k, v]) => `  ${k}: ${v}`),
    "",
    llm.some(([, v]) => v === "set")
      ? "A model key is set."
      : "No model key. Dry-run and --provider mock still work.",
    search.some(([, v]) => v === "set")
      ? "A search key is set."
      : "No search key. Research drones will not invent URLs. OpenRouter can use :online.",
    "",
    "codex:",
    `  cli: ${codex.installed ? "installed" : "missing"}`,
    `  login: ${codex.loggedIn}`,
    codex.installed && codex.loggedIn === "yes"
      ? "Codex CLI is logged in. --provider codex can run without an API key."
      : "Codex CLI is not ready. --provider codex needs the codex binary and a ChatGPT login.",
  ];
  return lines.join("\n");
}
