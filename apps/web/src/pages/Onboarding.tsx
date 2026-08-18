import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { rpc } from "../lib/rpc";

const QUESTIONS = [
  {
    q: "你主要想让我帮你做什么？",
    sub: "选一个最接近的，或者自己输入。",
    opts: [
      "收件箱和邮件",
      "Slack 和消息",
      "编程和代码仓库",
      "研究和写作",
      "什么都来一点",
    ],
  },
  {
    q: "你希望我用什么风格写作？",
    sub: "除非你另外说明，否则我会保持这个风格。",
    opts: [
      "简洁利落",
      "亲切随和",
      "精致 / 正式",
      "跟随我的草稿风格",
    ],
  },
];

type CatalogEntry = {
  provider: string;
  providerName?: string;
  id: string;
  label: string;
  billing: string;
  auth?: "api-key" | "oauth" | "both";
  oauthLabel?: string;
  subscription?: boolean;
  signIn?: "device-code";
};

function providerHint(entry: CatalogEntry) {
  if (entry.signIn === "device-code") {
    if (entry.provider === "openai-codex") return "ChatGPT Plus/Pro";
    if (entry.provider === "github-copilot") return "Copilot";
    if (entry.provider === "xai") return "SuperGrok / 密钥";
    return "登录";
  }
  if (entry.auth === "oauth") return "跳过或部署密钥";
  return "API key";
}

export function OnboardingPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<"loading" | "model" | "bot" | "questions">("loading");
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("openrouter");
  const [modelId, setModelId] = useState("deepseek/deepseek-v4-flash-0731");
  const [apiKey, setApiKey] = useState("");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [answers, setAnswers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [oauth, setOauth] = useState<{
    verificationUri: string;
    userCode: string;
  } | null>(null);
  const [oauthPending, setOauthPending] = useState(false);

  useEffect(() => {
    void Promise.all([rpc.me(), rpc.models.list().catch(() => [])])
      .then(([me, models]) => {
        setCatalog(models);
        const preferred =
          models.find(
            (entry) => entry.provider === me.defaultProvider && entry.id === me.defaultModel,
          ) ??
          models.find((entry) => entry.provider === me.defaultProvider) ??
          models[0];
        if (preferred) {
          setProvider(preferred.provider);
          setModelId(preferred.id);
        }
        setStep("model");
      })
      .catch(() => setStep("bot"));
  }, []);

  const providers = useMemo(() => {
    const seen = new Map<string, CatalogEntry>();
    for (const entry of catalog) {
      if (!seen.has(entry.provider)) seen.set(entry.provider, entry);
    }
    return [...seen.values()];
  }, [catalog]);

  const filteredProviders = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return providers;
    const matching = new Set(
      catalog
        .filter((entry) =>
          `${entry.provider} ${entry.providerName ?? ""} ${entry.label} ${entry.id} ${entry.billing} ${entry.oauthLabel ?? ""}`
            .toLowerCase()
            .includes(q),
        )
        .map((entry) => entry.provider),
    );
    return providers.filter((entry) => matching.has(entry.provider));
  }, [catalog, providers, query]);

  const modelsForProvider = useMemo(
    () => catalog.filter((entry) => entry.provider === provider),
    [catalog, provider],
  );

  const selected = modelsForProvider.find((entry) => entry.id === modelId) ?? modelsForProvider[0];
  const deviceSignIn = selected?.signIn === "device-code";
  const acceptsKey = selected?.auth !== "oauth";
  const signInLabel = selected?.oauthLabel ?? "登录";

  async function saveModel() {
    setError(null);
    try {
      if (apiKey) {
        await rpc.models.connect({
          provider,
          apiKey,
          modelId,
          label: selected?.providerName ?? provider,
        });
      }
      await rpc.models.setDefault({ provider, modelId });
      setStep("bot");
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法保存模型");
    }
  }

  async function startDeviceSignIn() {
    setError(null);
    setOauthPending(true);
    try {
      const started = await rpc.models.beginOAuth({
        provider,
        modelId,
        label: selected?.providerName ?? provider,
      });
      setOauth({
        verificationUri: started.verificationUri,
        userCode: started.userCode,
      });
      window.open(started.verificationUri, "_blank", "noopener,noreferrer");
      for (let i = 0; i < 180; i += 1) {
        const row = await rpc.models.completeOAuth({ loginId: started.loginId });
        if (row.status === "connected") {
          await rpc.models.setDefault({ provider, modelId });
          setOauth(null);
          setStep("bot");
          return;
        }
        if (row.status === "error") {
          setError(row.error);
          setOauth(null);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      setError("登录超时，请重试。");
      setOauth(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法开始登录");
      setOauth(null);
    } finally {
      setOauthPending(false);
    }
  }

  async function createBot() {
    const instructions = answers.length
      ? `User setup:\n${answers.map((a) => `- ${a}`).join("\n")}`
      : description;
    const bot = await rpc.bots.create({
      name: name.trim(),
      title,
      description,
      instructions,
      notifyOnFinish: true,
    });
    navigate(`/app/${bot.id}`);
  }

  const question = QUESTIONS[answers.length];

  return (
    <div className="flex min-h-full items-center justify-center bg-[#0D0D0E] px-6">
      <div className="w-[560px]">
        {step === "loading" ? <p className="text-[#85858A]">加载中…</p> : null}
        {step === "model" ? (
          <div>
            <h1 className="text-[32px] font-medium text-[#F1F1F2]">连接模型</h1>
            <p className="mt-2 text-[#85858A]">
              Rakazo 不支付模型使用费用。粘贴 API key，使用 ChatGPT、Copilot 或 SuperGrok
              订阅登录；如果此部署已配置 key，也可以跳过。
            </p>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索服务商和模型"
              className="mt-8 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
            />
            <div className="mt-3 max-h-48 overflow-y-auto rounded-[11px] border border-[#26262A]">
              {filteredProviders.map((entry) => (
                <button
                  key={entry.provider}
                  type="button"
                  onClick={() => {
                    setProvider(entry.provider);
                    const first = catalog.find((item) => item.provider === entry.provider);
                    if (first) setModelId(first.id);
                    setOauth(null);
                    setError(null);
                  }}
                  className={`flex w-full items-center justify-between border-b border-[#202023] px-3.5 py-2.5 text-left last:border-0 ${
                    entry.provider === provider ? "bg-[#1A1A1D]" : "hover:bg-[#161618]"
                  }`}
                >
                  <span className="text-[15px] text-[#ECECEE]">
                    {entry.providerName ?? entry.provider}
                  </span>
                  <span className="text-[12px] text-[#85858A]">{providerHint(entry)}</span>
                </button>
              ))}
            </div>
            <label className="mt-4 block text-sm text-[#85858A]">
              模型
              <select
                value={selected?.id ?? modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
              >
                {modelsForProvider.map((entry) => (
                  <option key={`${entry.provider}:${entry.id}`} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-2 text-[13px] text-[#85858A]">{selected?.billing}</p>
            {deviceSignIn ? (
              <div className="mt-4">
                {oauth ? (
                  <div className="rounded-[11px] border border-[#26262A] px-3.5 py-3">
                    <p className="text-sm text-[#85858A]">
                      请在以下地址输入设备码：{" "}
                      <a
                        href={oauth.verificationUri}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#ECECEE] underline"
                      >
                        {oauth.verificationUri.replace(/^https:\/\//, "")}
                      </a>
                    </p>
                    <p className="mt-2 font-mono text-[22px] tracking-[0.2em] text-[#F1F1F2]">
                      {oauth.userCode}
                    </p>
                    <p className="mt-2 text-sm text-[#85858A]">等待登录…</p>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={oauthPending}
                    onClick={() => void startDeviceSignIn()}
                    className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[#17171A] disabled:opacity-40"
                  >
                    {oauthPending ? "正在启动…" : signInLabel}
                  </button>
                )}
              </div>
            ) : null}
            {acceptsKey ? (
              <label className="mt-4 block text-sm text-[#85858A]">
                {deviceSignIn ? "或粘贴 API key" : "API key"}
                <input
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-…"
                  type="password"
                  className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
                />
              </label>
            ) : deviceSignIn ? null : (
              <p className="mt-4 text-sm text-[#85858A]">
                该服务商无法在此粘贴 key。如果此部署已配置凭据，可直接跳过。
              </p>
            )}
            {error ? <p className="mt-3 text-sm text-[#E65707]">{error}</p> : null}
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                disabled={oauthPending}
                onClick={() => void saveModel()}
                className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[#17171A] disabled:opacity-40"
              >
                继续
              </button>
              <button type="button" onClick={() => setStep("bot")} className="text-[#85858A]">
                暂时跳过
              </button>
            </div>
          </div>
        ) : null}
        {step === "bot" ? (
          <div>
            <h1 className="text-[32px] font-medium text-[#F1F1F2]">创建你的第一个助手</h1>
            <label className="mt-8 block text-sm text-[#85858A]">
              名称
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="给助手起个名字"
                className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
              />
            </label>
            <label className="mt-4 block text-sm text-[#85858A]">
              标题
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="描述这个助手能做什么"
                className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
              />
            </label>
            <label className="mt-4 block text-sm text-[#85858A]">
              描述
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="这个助手的用途"
                rows={4}
                className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
              />
            </label>
            <button
              type="button"
              disabled={!name.trim()}
              onClick={() => setStep("questions")}
              className="mt-6 rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[#17171A] disabled:opacity-40"
            >
              继续
            </button>
          </div>
        ) : null}
        {step === "questions" && question ? (
          <div className="rounded-[20px] bg-[#1A1A1D] p-5">
            <div className="text-[17px] font-medium text-[#F1F1F2]">{question.q}</div>
            <div className="mt-1 text-[15px] text-[#85858A]">{question.sub}</div>
            <div className="mt-3.5 overflow-hidden rounded-[13px] border border-[#232326]">
              {question.opts.map((opt, i) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setAnswers((a) => [...a, opt])}
                  className="flex w-full items-center gap-3.5 border-b border-[#202023] px-4 py-3.5 text-left last:border-0 hover:bg-[#222226]"
                >
                  <span className="grid h-[22px] w-[22px] place-items-center rounded-[6px] bg-[#232327] text-[12.5px] text-[#9A9AA0]">
                    {String.fromCharCode(65 + i)}
                  </span>
                  <span className="text-[15.5px] text-[#ECECEE]">{opt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {step === "questions" && !question ? (
          <div>
            <h1 className="text-[32px] font-medium text-[#F1F1F2]">设置完成。</h1>
            <p className="mt-2 text-[#85858A]">你一发来任务，我就会立即开始处理。</p>
            <button
              type="button"
              onClick={() => void createBot()}
              className="mt-6 rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[#17171A]"
            >
              打开 Rakazo
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
