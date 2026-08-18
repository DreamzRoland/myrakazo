import {
  createProvider,
  envApiKeyAuth,
  type Api,
  type Model,
  type Models,
  type Provider,
  type ThinkingLevelMap,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";

/**
 * Multiple custom OpenAI-compatible providers (relays like one-api/new-api, or
 * direct vLLM/llama.cpp servers), each with per-model overrides for context
 * window, max output tokens, vision, reasoning, and a default thinking level.
 *
 * Configuration sources, DB (web UI) first and env as fallback:
 *   - DeploymentSettings.customProvidersJson — JSON array of CustomProviderConfig
 *   - CUSTOM_LLM_* env vars (single legacy provider, id "custom-llm")
 */

export const CUSTOM_LLM_PROVIDER_ID = "custom-llm";
export const LEGACY_CUSTOM_LLM_ENV_ID = "custom-llm";

const DEFAULT_DISPLAY_NAME = "Custom LLM";
const DEFAULT_CONTEXT = 200_000;
const DEFAULT_MAX_TOKENS = 16_384;

export type CustomThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export const CUSTOM_API_FORMATS = [
  "openai-completions",
  "anthropic-messages",
  "openai-responses",
  "google-generative-ai",
] as const;
export type CustomApiFormat = (typeof CUSTOM_API_FORMATS)[number];

const API_IMPLS: Record<CustomApiFormat, () => ReturnType<typeof openAICompletionsApi>> = {
  "openai-completions": openAICompletionsApi,
  "anthropic-messages": anthropicMessagesApi,
  "openai-responses": openAIResponsesApi,
  "google-generative-ai": googleGenerativeAIApi,
};

export type CustomModelConfig = {
  id: string;
  label?: string;
  contextWindow?: number;
  maxTokens?: number;
  vision?: boolean;
  reasoning?: boolean;
  /** Default thinking level requested for this model. */
  think?: CustomThinkingLevel;
};

export type CustomProviderConfig = {
  /** Slug used as the catalog provider id: ^[a-z0-9][a-z0-9-]{0,31}$ */
  id: string;
  /** e.g. http://host:3000/v1 */
  baseUrl: string;
  displayName: string;
  models: CustomModelConfig[];
  /** Wire protocol; defaults to openai-completions. */
  apiFormat?: CustomApiFormat;
  /** Optional shared API key for this provider (deployment-level). */
  apiKey?: string;
  /** Provider-level defaults; per-model values win. */
  vision?: boolean;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
};

const FULL_THINKING_LEVEL_MAP: ThinkingLevelMap = {
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
};

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseApiFormat(value: unknown): CustomApiFormat | undefined {
  return (
    typeof value === "string" && (CUSTOM_API_FORMATS as readonly string[]).includes(value)
      ? (value as CustomApiFormat)
      : undefined
  );
}

/** Parse and sanitize the JSON column. Returns [] for null/empty/invalid input. */
export function parseCustomProvidersJson(json: string | null | undefined): CustomProviderConfig[] {
  if (!json?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const providers: CustomProviderConfig[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null) continue;
    const raw = entry as Record<string, unknown>;
    const id = str(raw.id);
    const baseUrl = str(raw.baseUrl)?.replace(/\/+$/, "");
    if (!id || !baseUrl || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) continue;
    const models: CustomModelConfig[] = Array.isArray(raw.models)
      ? raw.models
          .map((m): CustomModelConfig | undefined => {
            if (typeof m !== "object" || m === null) return undefined;
            const mm = m as Record<string, unknown>;
            const modelId = str(mm.id);
            if (!modelId) return undefined;
            const out: CustomModelConfig = { id: modelId };
            const label = str(mm.label);
            if (label) out.label = label;
            if (typeof mm.contextWindow === "number" && mm.contextWindow > 0) {
              out.contextWindow = mm.contextWindow;
            }
            if (typeof mm.maxTokens === "number" && mm.maxTokens > 0) {
              out.maxTokens = mm.maxTokens;
            }
            if (typeof mm.vision === "boolean") out.vision = mm.vision;
            if (typeof mm.reasoning === "boolean") out.reasoning = mm.reasoning;
            const think = str(mm.think);
            if (
              think &&
              (["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const).includes(
                think as CustomThinkingLevel,
              )
            ) {
              out.think = think as CustomThinkingLevel;
            }
            return out;
          })
          .filter((m): m is CustomModelConfig => m !== undefined)
      : [];
    if (models.length === 0) continue;
    const apiKey = str(raw.apiKey);
    providers.push({
      id,
      baseUrl,
      displayName: str(raw.displayName) ?? id,
      models,
      apiFormat: parseApiFormat(raw.apiFormat),
      ...(apiKey ? { apiKey } : {}),
      vision: typeof raw.vision === "boolean" ? raw.vision : undefined,
      reasoning: typeof raw.reasoning === "boolean" ? raw.reasoning : undefined,
      contextWindow:
        typeof raw.contextWindow === "number" && raw.contextWindow > 0
          ? raw.contextWindow
          : undefined,
      maxTokens:
        typeof raw.maxTokens === "number" && raw.maxTokens > 0 ? raw.maxTokens : undefined,
    });
  }
  return providers;
}

/** Legacy single-provider env config, surfaced as one provider entry. */
export function customProvidersFromEnv(): CustomProviderConfig[] {
  const baseUrl = process.env.CUSTOM_LLM_BASE_URL?.trim().replace(/\/+$/, "");
  const rawModels = process.env.CUSTOM_LLM_MODELS?.trim();
  if (!baseUrl || !rawModels) return [];
  const models: CustomModelConfig[] = rawModels
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [id, label] = entry.split("|");
      return { id: (id ?? "").trim(), label: label?.trim() || undefined };
    })
    .filter((m) => m.id);
  if (models.length === 0) return [];
  return [
    {
      id: LEGACY_CUSTOM_LLM_ENV_ID,
      baseUrl,
      displayName: process.env.CUSTOM_LLM_DISPLAY_NAME?.trim() || DEFAULT_DISPLAY_NAME,
      models,
      apiFormat: parseApiFormat(process.env.CUSTOM_LLM_API_FORMAT),
      vision: (process.env.CUSTOM_LLM_VISION ?? "true").toLowerCase() !== "false",
      reasoning: (process.env.CUSTOM_LLM_REASONING ?? "false").toLowerCase() === "true",
      contextWindow: num(Number(process.env.CUSTOM_LLM_CONTEXT), DEFAULT_CONTEXT),
      maxTokens: num(Number(process.env.CUSTOM_LLM_MAX_TOKENS), DEFAULT_MAX_TOKENS),
    },
  ];
}

/**
 * Read provider configs from a DeploymentSettings row. Returns null when the
 * JSON column is unset (caller falls back to env), [] when explicitly empty.
 */
export function customProvidersFromSettingsRow(
  row:
    | (Partial<{ customProvidersJson: string | null }> | null)
    | undefined
    | null,
): CustomProviderConfig[] | null {
  if (row?.customProvidersJson == null) return null;
  return parseCustomProvidersJson(row.customProvidersJson);
}

function envKeyNames(providerId: string): string[] {
  const suffix = providerId.toUpperCase().replace(/-/g, "_");
  return [`CUSTOM_LLM_${suffix}_API_KEY`, "CUSTOM_LLM_API_KEY"];
}

function modelFromConfig(
  entry: CustomModelConfig,
  provider: CustomProviderConfig,
): Model<Api> {
  const think = entry.think ?? "off";
  const vision = entry.vision ?? provider.vision ?? true;
  const reasoning =
    entry.reasoning ?? (think !== "off" ? true : (provider.reasoning ?? false));
  return {
    id: entry.id,
    name: entry.label || entry.id,
    api: provider.apiFormat ?? "openai-completions",
    baseUrl: provider.baseUrl,
    provider: provider.id,
    reasoning,
    input: vision ? ["text", "image"] : ["text"],
    contextWindow: num(entry.contextWindow ?? provider.contextWindow, DEFAULT_CONTEXT),
    maxTokens: num(entry.maxTokens ?? provider.maxTokens, DEFAULT_MAX_TOKENS),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...(think !== "off" ? { thinkingLevelMap: FULL_THINKING_LEVEL_MAP } : {}),
  } as unknown as Model<Api>;
}

export function buildCustomProviders(configs: CustomProviderConfig[]): Provider[] {
  const seen = new Set<string>();
  const providers: Provider[] = [];
  for (const config of configs) {
    if (seen.has(config.id)) continue;
    seen.add(config.id);
    providers.push(
      createProvider({
        id: config.id,
        name: config.displayName,
        baseUrl: config.baseUrl,
        auth: {
          apiKey: envApiKeyAuth(`${config.displayName} API key`, envKeyNames(config.id)),
        },
        models: config.models.map((entry) => modelFromConfig(entry, config)),
        api: API_IMPLS[config.apiFormat ?? "openai-completions"](),
      }),
    );
  }
  return providers;
}

/** Default thinking level per "providerId/modelId" key for custom models. */
export function customThinkingDefaults(configs: CustomProviderConfig[]): Map<string, CustomThinkingLevel> {
  const map = new Map<string, CustomThinkingLevel>();
  for (const config of configs) {
    for (const model of config.models) {
      map.set(`${config.id}/${model.id}`, model.think ?? "off");
    }
  }
  return map;
}

/**
 * Register custom providers onto a fresh Models collection.
 * `undefined` falls back to env; null/[] registers none.
 */
export function withCustomProviders(
  models: Models,
  configs?: CustomProviderConfig[] | null,
): Models {
  const effective = configs === undefined || configs === null ? customProvidersFromEnv() : configs;
  const mutable = models as unknown as {
    setProvider(provider: Provider): void;
    deleteProvider(id: string): void;
  };
  for (const provider of buildCustomProviders(effective)) {
    mutable.setProvider(provider);
  }
  return models;
}

/**
 * Check whether a provider id collides with a built-in pi provider (or the
 * scripted runtime) so custom slugs can be rejected server-side.
 */
export function isReservedProviderId(
  id: string,
  builtinIds: readonly string[],
): boolean {
  return id === "scripted" || builtinIds.includes(id);
}
