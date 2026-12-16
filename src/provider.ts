import { createCodexProvider } from "./codex.js";
import { estimateUsd } from "./pricing.js";
import { redact } from "./util.js";

export interface LLMRequest {
  model: string;
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
}

export interface LLMResponse {
  text: string;
  tokens: number;
  usd: number;
}

export interface LLM {
  id: string;
  complete(req: LLMRequest): Promise<LLMResponse>;
}

export type ProviderName = "openrouter" | "openai" | "groq" | "google" | "anthropic" | "codex" | "mock";

export interface ModelMap {
  drone: string;
  scout: string;
  warden: string;
  assayer: string;
  scribe: string;
}

const PRESETS: Record<Exclude<ProviderName, "mock" | "codex">, ModelMap> = {
  openrouter: {
    drone: "openai/gpt-4o-mini",
    scout: "anthropic/claude-3.5-sonnet",
    warden: "google/gemini-2.0-flash-001",
    assayer: "openai/gpt-4o",
    scribe: "openai/gpt-4o-mini",
  },
  openai: {
    drone: "gpt-4o-mini",
    scout: "gpt-4o",
    warden: "gpt-4o",
    assayer: "gpt-4o",
    scribe: "gpt-4o-mini",
  },
  groq: {
    drone: "llama-3.1-8b-instant",
    scout: "llama-3.3-70b-versatile",
    warden: "llama-3.3-70b-versatile",
    assayer: "llama-3.3-70b-versatile",
    scribe: "llama-3.1-8b-instant",
  },
  google: {
    drone: "gemini-2.0-flash-lite",
    scout: "gemini-2.0-flash",
    warden: "gemini-2.0-flash",
    assayer: "gemini-2.0-flash",
    scribe: "gemini-2.0-flash-lite",
  },
  anthropic: {
    drone: "claude-3-5-haiku-latest",
    scout: "claude-3-5-sonnet-latest",
    warden: "claude-3-5-sonnet-latest",
    assayer: "claude-3-5-sonnet-latest",
    scribe: "claude-3-5-haiku-latest",
  },
};

const WARDEN_ALTS: Record<Exclude<ProviderName, "mock" | "codex">, string[]> = {
  openrouter: ["google/gemini-2.0-flash-001", "anthropic/claude-3.5-sonnet", "openai/gpt-4o", "openai/gpt-4o-mini"],
  openai: ["gpt-4o", "gpt-4o-mini", "o3-mini"],
  groq: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  google: ["gemini-2.0-flash", "gemini-2.0-flash-lite"],
  anthropic: ["claude-3-5-sonnet-latest", "claude-3-5-haiku-latest"],
};

export function presetModels(name: Exclude<ProviderName, "mock" | "codex">): ModelMap {
  return { ...PRESETS[name] };
}

/** Wardens interrogate with a different model than the drone they review. */
export function ensureDistinctWarden(models: ModelMap, name: ProviderName): { models: ModelMap; note?: string } {
  if (name === "mock") {
    return {
      models: {
        drone: "mock-drone",
        scout: "mock-scout",
        warden: "mock-warden",
        assayer: "mock-assayer",
        scribe: "mock-scribe",
      },
    };
  }
  if (name === "codex") {
    return { models, note: "codex uses one CLI for every caste, so the warden is not a different model" };
  }
  if (models.warden !== models.drone) return { models };
  const alt = WARDEN_ALTS[name].find((m) => m !== models.drone);
  if (!alt) {
    return { models, note: "warden model matches the drone; set SWARM_WARDEN_MODEL to a different model" };
  }
  return {
    models: { ...models, warden: alt },
    note: `warden model moved to ${alt} so it is not the same as the drone`,
  };
}

export function detectProvider(env: NodeJS.ProcessEnv, explicit?: string): ProviderName | null {
  if (explicit === "mock") return "mock";
  if (
    explicit === "openrouter" ||
    explicit === "openai" ||
    explicit === "groq" ||
    explicit === "google" ||
    explicit === "anthropic" ||
    explicit === "codex"
  ) {
    return explicit;
  }
  if (env.OPENROUTER_API_KEY) return "openrouter";
  if (env.OPENAI_API_KEY) return "openai";
  if (env.GROQ_API_KEY) return "groq";
  if (env.GOOGLE_API_KEY || env.GEMINI_API_KEY) return "google";
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

function applyOverrides(models: ModelMap, env: NodeJS.ProcessEnv, file?: Partial<ModelMap>): ModelMap {
  return {
    drone: env.SWARM_DRONE_MODEL || file?.drone || models.drone,
    scout: env.SWARM_SCOUT_MODEL || file?.scout || models.scout,
    warden: env.SWARM_WARDEN_MODEL || file?.warden || models.warden,
    assayer: env.SWARM_ASSAYER_MODEL || file?.assayer || models.assayer,
    scribe: env.SWARM_SCRIBE_MODEL || file?.scribe || models.scribe,
  };
}

export function resolveModels(name: ProviderName, env: NodeJS.ProcessEnv, file?: Partial<ModelMap>): { models: ModelMap; note?: string } {
  if (name === "mock") return ensureDistinctWarden(PRESETS.openai, "mock");
  if (name === "codex") {
    const models: ModelMap = { drone: "codex", scout: "codex", warden: "codex", assayer: "codex", scribe: "codex" };
    return { models, note: "codex uses one CLI for every caste, so the warden is not a different model" };
  }
  const base = applyOverrides(presetModels(name), env, file);
  return ensureDistinctWarden(base, name);
}

interface ChatBody {
  choices?: { message?: { content?: string | null } }[];
  usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

async function openaiCompat(opts: {
  id: string;
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  req: LLMRequest;
  fetchImpl: typeof fetch;
}): Promise<LLMResponse> {
  const res = await opts.fetchImpl(`${opts.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${opts.apiKey}`,
      ...opts.headers,
    },
    body: JSON.stringify({
      model: opts.req.model,
      temperature: opts.req.temperature ?? 0.4,
      max_tokens: opts.req.maxTokens ?? 800,
      messages: [
        { role: "system", content: opts.req.system },
        { role: "user", content: opts.req.user },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const body = (await res.json().catch(() => ({}))) as ChatBody;
  if (!res.ok) {
    const message = body.error?.message || res.statusText || "request failed";
    throw new Error(`${opts.id} HTTP ${res.status}: ${redact(message)}`);
  }
  const text = body.choices?.[0]?.message?.content ?? "";
  const tokens = body.usage?.total_tokens ?? Math.ceil((opts.req.user.length + text.length) / 4);
  return { text, tokens, usd: estimateUsd(opts.req.model, tokens) };
}

async function anthropicComplete(apiKey: string, req: LLMRequest, fetchImpl: typeof fetch): Promise<LLMResponse> {
  const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: req.model,
      max_tokens: req.maxTokens ?? 800,
      system: req.system,
      messages: [{ role: "user", content: req.user }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    content?: { text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(`anthropic HTTP ${res.status}: ${redact(body.error?.message || res.statusText)}`);
  }
  const text = body.content?.map((c) => c.text ?? "").join("\n") ?? "";
  const tokens = (body.usage?.input_tokens ?? 0) + (body.usage?.output_tokens ?? 0) || Math.ceil(text.length / 4);
  return { text, tokens, usd: estimateUsd(req.model, tokens) };
}

export function createProvider(name: Exclude<ProviderName, "mock">, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch): LLM {
  if (name === "codex") {
    const concurrency = Number(env.SWARM_CODEX_CONCURRENCY);
    return createCodexProvider({ concurrency: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 2 });
  }
  if (name === "openrouter") {
    const key = env.OPENROUTER_API_KEY;
    if (!key) throw new Error("OPENROUTER_API_KEY is not set");
    return {
      id: "openrouter",
      complete: (req) =>
        openaiCompat({
          id: "openrouter",
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: key,
          headers: { "HTTP-Referer": "https://github.com/accretionlabs/swarm", "X-Title": "Swarm" },
          req,
          fetchImpl,
        }),
    };
  }
  if (name === "openai") {
    const key = env.OPENAI_API_KEY;
    if (!key) throw new Error("OPENAI_API_KEY is not set");
    return {
      id: "openai",
      complete: (req) =>
        openaiCompat({
          id: "openai",
          baseUrl: env.OPENAI_BASE_URL || "https://api.openai.com/v1",
          apiKey: key,
          req,
          fetchImpl,
        }),
    };
  }
  if (name === "groq") {
    const key = env.GROQ_API_KEY;
    if (!key) throw new Error("GROQ_API_KEY is not set");
    return {
      id: "groq",
      complete: (req) =>
        openaiCompat({
          id: "groq",
          baseUrl: "https://api.groq.com/openai/v1",
          apiKey: key,
          req,
          fetchImpl,
        }),
    };
  }
  if (name === "google") {
    const key = env.GOOGLE_API_KEY || env.GEMINI_API_KEY;
    if (!key) throw new Error("GOOGLE_API_KEY is not set");
    return {
      id: "google",
      complete: (req) =>
        openaiCompat({
          id: "google",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: key,
          req,
          fetchImpl,
        }),
    };
  }
  const key = env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set");
  return { id: "anthropic", complete: (req) => anthropicComplete(key, req, fetchImpl) };
}

export const MODEL_FALLBACKS = [
  "gpt-4o-mini",
  "llama-3.3-70b-versatile",
  "gemini-2.0-flash",
  "claude-3-5-haiku-latest",
];

export function nextModel(current: string, caste: "drone" | "strong"): string {
  const pool = caste === "drone" ? MODEL_FALLBACKS : [...MODEL_FALLBACKS].reverse();
  const idx = pool.indexOf(current);
  return pool[(idx + 1) % pool.length] ?? current;
}
