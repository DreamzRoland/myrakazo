import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";

type ThinkLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
type ApiFormat = "openai-completions" | "anthropic-messages" | "openai-responses" | "google-generative-ai";
const API_FORMATS: Array<{ value: ApiFormat; label: string }> = [
  { value: "openai-completions", label: "OpenAI 聊天补全 (/v1/chat/completions)" },
  { value: "anthropic-messages", label: "Anthropic Messages (/v1/messages)" },
  { value: "openai-responses", label: "OpenAI Responses (/v1/responses)" },
  { value: "google-generative-ai", label: "Gemini (generateContent)" },
];
const THINK_LEVELS: ThinkLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

type ModelDraft = {
  id: string;
  label: string;
  contextWindow: string;
  maxTokens: string;
  vision: boolean;
  reasoning: boolean;
  think: ThinkLevel;
};

type ProviderDraft = {
  id: string;
  displayName: string;
  baseUrl: string;
  apiFormat: ApiFormat;
  apiKey: string;
  apiKeySet: boolean;
  vision: boolean;
  reasoning: boolean;
  contextWindow: string;
  maxTokens: string;
  models: ModelDraft[];
};

const emptyModel = (): ModelDraft => ({
  id: "",
  label: "",
  contextWindow: "",
  maxTokens: "",
  vision: true,
  reasoning: false,
  think: "off",
});

const emptyProvider = (): ProviderDraft => ({
  id: "",
  displayName: "",
  baseUrl: "",
  apiFormat: "openai-completions",
  apiKey: "",
  apiKeySet: false,
  vision: true,
  reasoning: false,
  contextWindow: "200000",
  maxTokens: "16384",
  models: [emptyModel()],
});

const inputClass =
  "w-full rounded-[9px] border border-[#26262A] bg-[#17171A] px-3 py-2 text-[13.5px] text-[#ECECEE] outline-none focus:border-[#3A3A40]";
const cellClass =
  "w-full rounded-[8px] border border-[#232327] bg-[#131316] px-2.5 py-1.5 text-[13px] text-[#ECECEE] outline-none focus:border-[#3A3A40]";

function toDraft(provider: {
  id: string;
  baseUrl: string;
  displayName: string;
  apiFormat?: string;
  apiKeySet?: boolean;
  models: Array<{
    id: string;
    label?: string;
    contextWindow?: number;
    maxTokens?: number;
    vision?: boolean;
    reasoning?: boolean;
    think?: string;
  }>;
  vision?: boolean;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
}): ProviderDraft {
  return {
    id: provider.id,
    displayName: provider.displayName,
    baseUrl: provider.baseUrl,
    apiFormat: (API_FORMATS.some((f) => f.value === provider.apiFormat)
      ? (provider.apiFormat as ApiFormat)
      : "openai-completions"),
    apiKey: "",
    apiKeySet: Boolean(provider.apiKeySet),
    vision: provider.vision ?? true,
    reasoning: provider.reasoning ?? false,
    contextWindow: provider.contextWindow ? String(provider.contextWindow) : "200000",
    maxTokens: provider.maxTokens ? String(provider.maxTokens) : "16384",
    models: provider.models.map((model) => ({
      id: model.id,
      label: model.label ?? "",
      contextWindow: model.contextWindow ? String(model.contextWindow) : "",
      maxTokens: model.maxTokens ? String(model.maxTokens) : "",
      vision: model.vision ?? true,
      reasoning: model.reasoning ?? false,
      think: (THINK_LEVELS.includes(model.think as ThinkLevel) ? model.think : "off") as ThinkLevel,
    })),
  };
}

function toPayload(draft: ProviderDraft) {
  return {
    id: draft.id.trim(),
    baseUrl: draft.baseUrl.trim(),
    displayName: draft.displayName.trim() || draft.id.trim(),
    apiFormat: draft.apiFormat,
    ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
    vision: draft.vision,
    reasoning: draft.reasoning,
    contextWindow: Number(draft.contextWindow) || 200000,
    maxTokens: Number(draft.maxTokens) || 16384,
    models: draft.models
      .filter((model) => model.id.trim())
      .map((model) => ({
        id: model.id.trim(),
        ...(model.label.trim() ? { label: model.label.trim() } : {}),
        ...(model.contextWindow.trim() ? { contextWindow: Number(model.contextWindow) } : {}),
        ...(model.maxTokens.trim() ? { maxTokens: Number(model.maxTokens) } : {}),
        vision: model.vision,
        reasoning: model.reasoning,
        think: model.think,
      })),
  };
}

export function DeploymentSettingsOverlay({
  onClose,
  embedded = false,
  onOpenSkills,
}: {
  onClose?: () => void;
  embedded?: boolean;
  onOpenSkills?: () => void;
}) {
  const [providers, setProviders] = useState<ProviderDraft[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [defaultRef, setDefaultRef] = useState("");
  const [probe, setProbe] = useState<Record<string, string>>({});

  useEffect(() => {
    void rpc
      .deployment.get()
      .then((settings) => {
        setProviders(settings.customProviders.map(toDraft));
        if (settings.defaultProvider && settings.defaultModel) {
          setDefaultRef(`${settings.defaultProvider}/${settings.defaultModel}`);
        }
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "无法加载设置"),
      )
      .finally(() => setLoading(false));
  }, []);

  function touch(update: (drafts: ProviderDraft[]) => ProviderDraft[]) {
    setProviders((prev) => update(prev.map((p) => ({ ...p }))));
    setSaved(false);
  }

  function patchProvider(index: number, patch: Partial<ProviderDraft>) {
    touch((drafts) => {
      drafts[index] = { ...drafts[index]!, ...patch };
      return drafts;
    });
  }

  function patchModel(providerIndex: number, modelIndex: number, patch: Partial<ModelDraft>) {
    touch((drafts) => {
      const provider = drafts[providerIndex]!;
      provider.models = provider.models.map((model, i) =>
        i === modelIndex ? { ...model, ...patch } : model,
      );
      return drafts;
    });
  }

  function addProvider() {
    touch((drafts) => {
      drafts.push(emptyProvider());
      return drafts;
    });
    setExpanded(providers.length);
  }

  function removeProvider(index: number) {
    touch((drafts) => {
      drafts.splice(index, 1);
      return drafts;
    });
    setExpanded(null);
  }

  function validate(): string | null {
    const ids = new Set<string>();
    for (const provider of providers) {
      const id = provider.id.trim();
      if (!id) return "每个服务商都需要一个 id（小写 slug，例如 my-relay）。";
      if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id))
        return `服务商 id "${id}" 必须是小写 slug（字母、数字、连字符）。`;
      if (ids.has(id)) return `服务商 id "${id}" 重复。`;
      ids.add(id);
      if (!provider.baseUrl.trim()) return `服务商 "${id}" 需要填写 Base URL。`;
      const models = provider.models.filter((model) => model.id.trim());
      if (models.length === 0) return `服务商 "${id}" 至少需要一个模型。`;
      for (const model of models) {
        if (!/^[^\s]+$/.test(model.id.trim()))
          return `模型 id "${model.id}" 不能包含空格。`;
      }
    }
    return null;
  }

  async function save() {
    setError(null);
    setSaved(false);
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    try {
      const [defaultProvider, defaultModel] = defaultRef.includes("/")
        ? (defaultRef.split("/") as [string, string])
        : [null, null];
      await rpc.deployment.update({
        customProviders: providers.map(toPayload),
        defaultProvider,
        defaultModel,
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存设置失败");
    } finally {
      setPending(false);
    }
  }

  async function clearAll() {
    setError(null);
    setSaved(false);
    setPending(true);
    try {
      await rpc.deployment.update({ customProviders: [] });
      setProviders([]);
      setExpanded(null);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "清除服务商失败");
    } finally {
      setPending(false);
    }
  }

  const body = (
        <div className={embedded ? "flex flex-col gap-3" : "rk-scroll flex-1 overflow-y-auto px-7 pb-2 pt-4"}>
          {loading ? (
            <p className="text-[14px] text-[#85858A]">加载中…</p>
          ) : (
            <div className="flex flex-col gap-3">
              {providers.length === 0 ? (
                <p className="rounded-[14px] border border-[#202023] bg-[#17171A] px-4 py-5 text-center text-[13.5px] text-[#85858A]">
                  还没有自定义服务商。添加一个即可将其模型加入模型目录。
                </p>
              ) : null}

              {providers.map((provider, index) => (
                <div
                  key={index}
                  className="overflow-hidden rounded-[16px] border border-[#232326] bg-[#17171A]"
                >
                  <div className="flex items-center gap-3 px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setExpanded(expanded === index ? null : index)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <span className="text-[#6C6C70]">{expanded === index ? "▾" : "▸"}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] text-[#ECECEE]">
                          {provider.displayName || provider.id || "新服务商"}
                        </span>
                        <span className="block truncate text-[12.5px] text-[#6C6C70]">
                          {provider.id || "（无 id）"} · {provider.baseUrl || "（无 Base URL）"} ·{" "}
                          {provider.models.filter((m) => m.id.trim()).length} 个模型
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeProvider(index)}
                      className="rounded-[8px] px-2.5 py-1 text-[12.5px] text-[#FF5364] hover:bg-[#232327]"
                    >
                      移除
                    </button>
                  </div>

                  {expanded === index ? (
                    <div className="flex flex-col gap-3.5 border-t border-[#202023] px-4 py-4">
                      <div className="grid grid-cols-3 gap-3">
                        <label className="flex flex-col gap-1">
                          <span className="text-[12px] text-[#85858A]">服务商 id（slug）</span>
                          <input
                            value={provider.id}
                            onChange={(e) => patchProvider(index, { id: e.target.value })}
                            placeholder="my-relay"
                            className={inputClass}
                            spellCheck={false}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[12px] text-[#85858A]">显示名</span>
                          <input
                            value={provider.displayName}
                            onChange={(e) => patchProvider(index, { displayName: e.target.value })}
                            placeholder="我的中转"
                            className={inputClass}
                            spellCheck={false}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[12px] text-[#85858A]">Base URL</span>
                          <input
                            value={provider.baseUrl}
                            onChange={(e) => patchProvider(index, { baseUrl: e.target.value })}
                            placeholder="http://host:3000/v1"
                            className={inputClass}
                            spellCheck={false}
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1">
                          <span className="text-[12px] text-[#85858A]">
                            API key{provider.apiKeySet ? "（已保存，留空则保持）" : ""}
                          </span>
                          <input
                            type="password"
                            value={provider.apiKey}
                            onChange={(e) => patchProvider(index, { apiKey: e.target.value })}
                            placeholder={provider.apiKeySet ? "••••••••" : "sk-…"}
                            className={inputClass}
                            spellCheck={false}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[12px] text-[#85858A]">API 格式</span>
                          <select
                            value={provider.apiFormat}
                            onChange={(e) =>
                              patchProvider(index, { apiFormat: e.target.value as ApiFormat })
                            }
                            className={inputClass}
                          >
                            {API_FORMATS.map((format) => (
                              <option key={format.value} value={format.value}>
                                {format.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="grid grid-cols-4 items-end gap-3">
                        <label className="flex flex-col gap-1">
                          <span className="text-[12px] text-[#85858A]">默认上下文窗口</span>
                          <input
                            value={provider.contextWindow}
                            onChange={(e) => patchProvider(index, { contextWindow: e.target.value })}
                            className={inputClass}
                            inputMode="numeric"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[12px] text-[#85858A]">默认最大输出</span>
                          <input
                            value={provider.maxTokens}
                            onChange={(e) => patchProvider(index, { maxTokens: e.target.value })}
                            className={inputClass}
                            inputMode="numeric"
                          />
                        </label>
                        <label className="flex items-center gap-2 pb-2.5 text-[13.5px] text-[#C9C9CE]">
                          <input
                            type="checkbox"
                            checked={provider.vision}
                            onChange={(e) => patchProvider(index, { vision: e.target.checked })}
                            className="h-4 w-4 accent-[#ECECEE]"
                          />
                          默认视觉
                        </label>
                        <label className="flex items-center gap-2 pb-2.5 text-[13.5px] text-[#C9C9CE]">
                          <input
                            type="checkbox"
                            checked={provider.reasoning}
                            onChange={(e) => patchProvider(index, { reasoning: e.target.checked })}
                            className="h-4 w-4 accent-[#ECECEE]"
                          />
                          默认推理
                        </label>
                      </div>

                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[12.5px] text-[#85858A]">
                            模型——每模型覆盖优先于服务商默认值；think = 默认思考等级
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              patchProvider(index, { models: [...provider.models, emptyModel()] })
                            }
                            className="rounded-[8px] border border-[#26262A] px-2.5 py-1 text-[12.5px] text-[#C9C9CE] hover:bg-[#1D1D20]"
                          >
                            + 模型
                          </button>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full border-separate border-spacing-y-1.5 text-left">
                            <thead>
                              <tr className="text-[11.5px] text-[#6C6C70]">
                                <th className="w-[19%] pl-1 font-normal">模型 id</th>
                                <th className="w-[17%] font-normal">显示名</th>
                                <th className="w-[12%] font-normal">上下文</th>
                                <th className="w-[12%] font-normal">最大输出</th>
                                <th className="w-[9%] text-center font-normal">视觉</th>
                                <th className="w-[9%] text-center font-normal">推理</th>
                                <th className="w-[14%] font-normal">思考</th>
                                <th className="w-[10%] font-normal">测活</th>
                                <th className="w-[8%] font-normal" />
                              </tr>
                            </thead>
                            <tbody>
                              {provider.models.map((model, modelIndex) => (
                                <tr key={modelIndex}>
                                  <td className="pl-1">
                                    <input
                                      value={model.id}
                                      onChange={(e) => patchModel(index, modelIndex, { id: e.target.value })}
                                      placeholder="gpt-4o"
                                      className={cellClass}
                                      spellCheck={false}
                                    />
                                  </td>
                                  <td>
                                    <input
                                      value={model.label}
                                      onChange={(e) =>
                                        patchModel(index, modelIndex, { label: e.target.value })
                                      }
                                      placeholder="（与 id 相同）"
                                      className={cellClass}
                                      spellCheck={false}
                                    />
                                  </td>
                                  <td>
                                    <input
                                      value={model.contextWindow}
                                      onChange={(e) =>
                                        patchModel(index, modelIndex, { contextWindow: e.target.value })
                                      }
                                      placeholder="默认"
                                      className={cellClass}
                                      inputMode="numeric"
                                    />
                                  </td>
                                  <td>
                                    <input
                                      value={model.maxTokens}
                                      onChange={(e) =>
                                        patchModel(index, modelIndex, { maxTokens: e.target.value })
                                      }
                                      placeholder="默认"
                                      className={cellClass}
                                      inputMode="numeric"
                                    />
                                  </td>
                                  <td className="text-center">
                                    <input
                                      type="checkbox"
                                      checked={model.vision}
                                      onChange={(e) =>
                                        patchModel(index, modelIndex, { vision: e.target.checked })
                                      }
                                      className="h-4 w-4 accent-[#ECECEE]"
                                    />
                                  </td>
                                  <td className="text-center">
                                    <input
                                      type="checkbox"
                                      checked={model.reasoning}
                                      onChange={(e) =>
                                        patchModel(index, modelIndex, { reasoning: e.target.checked })
                                      }
                                      className="h-4 w-4 accent-[#ECECEE]"
                                    />
                                  </td>
                                  <td>
                                    <select
                                      value={model.think}
                                      onChange={(e) =>
                                        patchModel(index, modelIndex, {
                                          think: e.target.value as ThinkLevel,
                                        })
                                      }
                                      className={cellClass}
                                    >
                                      {THINK_LEVELS.map((level) => (
                                        <option key={level} value={level}>
                                          {level}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td>
                                    <button
                                      type="button"
                                      disabled={!provider.id.trim() || !model.id.trim()}
                                      onClick={() => {
                                        const key = `${provider.id}/${model.id}`;
                                        setProbe((prev) => ({ ...prev, [key]: "测活中…" }));
                                        void rpc.models
                                          .test({
                                            provider: provider.id.trim(),
                                            modelId: model.id.trim(),
                                            apiKey: provider.apiKey.trim() || undefined,
                                          })
                                          .then((result) =>
                                            setProbe((prev) => ({
                                              ...prev,
                                              [key]: result.ok
                                                ? `通过 ${result.latencyMs}ms${result.message ? ` · ${result.message}` : ""}`
                                                : `失败 ${result.message}`,
                                            })),
                                          )
                                          .catch((err: unknown) =>
                                            setProbe((prev) => ({
                                              ...prev,
                                              [key]:
                                                err instanceof Error ? err.message : "测活失败",
                                            })),
                                          );
                                      }}
                                      className="rounded-[8px] border border-[#26262A] px-2 py-1 text-[12px] text-[#C9C9CE] disabled:opacity-40"
                                    >
                                      测活
                                    </button>
                                    {probe[`${provider.id}/${model.id}`] ? (
                                      <div className="mt-1 max-w-[140px] truncate text-[11px] text-[#85858A]">
                                        {probe[`${provider.id}/${model.id}`]}
                                      </div>
                                    ) : null}
                                  </td>
                                  <td className="text-center">
                                    {provider.models.length > 1 ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          patchProvider(index, {
                                            models: provider.models.filter(
                                              (_, i) => i !== modelIndex,
                                            ),
                                          })
                                        }
                                        className="text-[12px] text-[#FF5364]"
                                      >
                                        ✕
                                      </button>
                                    ) : null}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}

              <label className="flex flex-col gap-1">
                <span className="text-[12.5px] text-[#85858A]">部署默认模型（新建助手会继承）</span>
                <select
                  value={defaultRef}
                  onChange={(e) => {
                    setDefaultRef(e.target.value);
                    setSaved(false);
                  }}
                  className={inputClass}
                >
                  <option value="">（未设置）</option>
                  {providers.flatMap((provider) =>
                    provider.models
                      .filter((model) => provider.id.trim() && model.id.trim())
                      .map((model) => {
                        const value = `${provider.id.trim()}/${model.id.trim()}`;
                        return (
                          <option key={value} value={value}>
                            {provider.displayName || provider.id} / {model.label || model.id}
                          </option>
                        );
                      }),
                  )}
                </select>
              </label>

              <button
                type="button"
                onClick={addProvider}
                className="rounded-[14px] border border-dashed border-[#2E2E33] px-4 py-3 text-[13.5px] text-[#85858A] hover:border-[#3A3A40] hover:text-[#C9C9CE]"
              >
                + 添加服务商
              </button>

              {onOpenSkills ? (
                <button
                  type="button"
                  onClick={onOpenSkills}
                  className="text-left text-[12.5px] text-[#85858A] hover:text-[#C9C9CE]"
                >
                  全局 Skills 在左侧「全局 Skills」分区查阅和配置。
                </button>
              ) : (
                <p className="text-[12.5px] text-[#6C6C70]">
                  全局 Skills 请在设置 →「全局 Skills」中查阅和配置。
                </p>
              )}

              <p className="text-[12px] leading-relaxed text-[#6C6C70]">
                保存的服务商会立即出现在模型目录中——每位用户都可以在「连接模型」中选择它们。密钥由每位用户在该处粘贴，或在服务器上设置
                CUSTOM_LLM_&lt;ID&gt;_API_KEY 作为共享密钥。在助手已经使用后更改服务商 id
                会导致这些助手失效——请保持 id 稳定。
              </p>

              {error ? <p className="text-sm text-[#E65707]">{error}</p> : null}
              {saved ? (
                <p className="text-sm text-[#57B88A]">已保存，目录现已生效。</p>
              ) : null}
            </div>
          )}
        </div>
  );

  const footer = (
        <div
          className={`flex items-center justify-between gap-3 ${
            embedded ? "pt-2" : "border-t border-[#202023] px-7 py-4"
          }`}
        >
          <button
            type="button"
            disabled={pending || loading || providers.length === 0}
            onClick={() => void clearAll()}
            className="rounded-[11px] border border-[#26262A] px-4 py-2.5 text-[14px] text-[#FF5364] disabled:opacity-40"
          >
            全部移除
          </button>
          <div className="flex gap-3">
            {embedded || !onClose ? null : (
              <button
                type="button"
                onClick={onClose}
                className="rounded-[11px] border border-[#26262A] px-5 py-2.5 text-[14px] text-[#ECECEE]"
              >
                关闭
              </button>
            )}
            <button
              type="button"
              disabled={pending || loading}
              onClick={() => void save()}
              className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[14px] text-[#17171A] disabled:opacity-40"
            >
              {pending ? "保存中…" : "保存服务商"}
            </button>
          </div>
        </div>
  );

  if (embedded) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <div className="text-[17px] font-medium text-[#F1F1F2]">部署服务商</div>
          <p className="mt-1 text-[13.5px] text-[#7A7A80]">
            自定义 OpenAI 兼容服务商（中转、vLLM、one-api…）——支持按模型设置上下文窗口、输出上限与思考等级。
          </p>
        </div>
        {body}
        {footer}
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[rgba(4,4,5,.62)] p-10">
      <div className="flex max-h-full w-[880px] max-w-full flex-col overflow-hidden rounded-[26px] border border-[#232326] bg-[#141416] shadow-[0_40px_90px_rgba(0,0,0,.55)]">
        <div className="flex items-start justify-between px-7 pt-6">
          <div>
            <div className="text-2xl font-medium text-[#F1F1F2]">部署设置</div>
            <p className="mt-1 text-[13.5px] text-[#7A7A80]">
              自定义 OpenAI 兼容服务商（中转、vLLM、one-api…）——支持按模型设置上下文窗口、输出上限与思考等级。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full text-[#7A7A80] hover:bg-[#1D1D20] hover:text-[#C9C9CE]"
          >
            ✕
          </button>
        </div>
        {body}
        {footer}
      </div>
    </div>
  );
}
