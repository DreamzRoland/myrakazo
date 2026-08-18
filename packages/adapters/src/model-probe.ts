import type { CustomApiFormat, CustomProviderConfig } from "./pi-custom-provider.js";

export async function probeCustomModel(opts: {
  baseUrl: string;
  apiFormat?: CustomApiFormat;
  modelId: string;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const started = Date.now();
  const base = opts.baseUrl.replace(/\/+$/, "");
  const format = opts.apiFormat ?? "openai-completions";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
  try {
    const first = buildProbeRequest(base, format, opts.modelId, opts.apiKey);
    let res = await fetch(first.url, {
      method: "POST",
      headers: first.headers,
      body: JSON.stringify(first.body),
      signal: ctrl.signal,
    });
    let text = await res.text();
    if (res.status === 404 && format === "openai-completions" && !base.endsWith("/v1")) {
      const retry = buildProbeRequest(`${base}/v1`, format, opts.modelId, opts.apiKey);
      res = await fetch(retry.url, {
        method: "POST",
        headers: retry.headers,
        body: JSON.stringify(retry.body),
        signal: ctrl.signal,
      });
      text = await res.text();
    }
    const latencyMs = Date.now() - started;
    const snippet = text.slice(0, 240).replace(/\s+/g, " ").trim();
    if (!res.ok) {
      return { ok: false, latencyMs, message: `HTTP ${res.status}${snippet ? `: ${snippet}` : ""}` };
    }
    const preview = extractProbePreview(format, text);
    return { ok: true, latencyMs, message: preview || `HTTP ${res.status} 正常` };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "超时"
        : err instanceof Error
          ? err.message
          : "测活失败";
    return { ok: false, latencyMs, message };
  } finally {
    clearTimeout(timer);
  }
}

export function findCustomProvider(
  providers: CustomProviderConfig[],
  providerId: string,
): CustomProviderConfig | undefined {
  return providers.find((provider) => provider.id === providerId);
}

function buildProbeRequest(
  base: string,
  format: CustomApiFormat,
  modelId: string,
  apiKey?: string,
): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  const auth: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  if (format === "anthropic-messages") {
    return {
      url: `${base}/messages`,
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(apiKey ? { "x-api-key": apiKey } : {}),
      },
      body: {
        model: modelId,
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }],
      },
    };
  }
  if (format === "openai-responses") {
    return {
      url: `${base}/responses`,
      headers: { "content-type": "application/json", ...auth },
      body: { model: modelId, input: "ping", max_output_tokens: 16 },
    };
  }
  if (format === "google-generative-ai") {
    const qs = apiKey ? `?key=${encodeURIComponent(apiKey)}` : "";
    return {
      url: `${base}/models/${encodeURIComponent(modelId)}:generateContent${qs}`,
      headers: { "content-type": "application/json" },
      body: { contents: [{ parts: [{ text: "ping" }] }] },
    };
  }
  return {
    url: `${base}/chat/completions`,
    headers: { "content-type": "application/json", ...auth },
    body: {
      model: modelId,
      max_tokens: 16,
      stream: false,
      messages: [{ role: "user", content: "ping" }],
    },
  };
}

function extractProbePreview(format: CustomApiFormat, raw: string): string {
  try {
    const json = JSON.parse(raw) as Record<string, unknown>;
    if (format === "anthropic-messages") {
      const content = json.content as Array<{ text?: string }> | undefined;
      return content?.[0]?.text?.slice(0, 80) ?? "";
    }
    if (format === "openai-responses") {
      const output = json.output as Array<{ content?: Array<{ text?: string }> }> | undefined;
      return output?.[0]?.content?.[0]?.text?.slice(0, 80) ?? "";
    }
    if (format === "google-generative-ai") {
      const cands = json.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      return cands?.[0]?.content?.parts?.[0]?.text?.slice(0, 80) ?? "";
    }
    const choices = json.choices as Array<{ message?: { content?: string } }> | undefined;
    return choices?.[0]?.message?.content?.slice(0, 80) ?? "";
  } catch {
    return "";
  }
}
