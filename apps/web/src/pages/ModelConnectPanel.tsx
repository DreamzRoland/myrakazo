import { useEffect, useMemo, useState } from "react";
import { rpc } from "../lib/rpc";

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

type Credential = {
  id: string;
  provider: string;
  label: string;
  hasKey: boolean;
  isDefault: boolean;
  defaultModel: string | null;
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

export function ModelConnectPanel() {
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("");
  const [modelId, setModelId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [oauth, setOauth] = useState<{
    verificationUri: string;
    userCode: string;
  } | null>(null);
  const [oauthPending, setOauthPending] = useState(false);
  const [meDefault, setMeDefault] = useState<string | null>(null);

  async function refresh() {
    const [me, models, creds] = await Promise.all([
      rpc.me(),
      rpc.models.list(),
      rpc.models.credentials(),
    ]);
    setCatalog(models);
    setCredentials(creds);
    setMeDefault(
      me.defaultProvider && me.defaultModel ? `${me.defaultProvider}/${me.defaultModel}` : null,
    );
    setProvider((current) => {
      if (current && models.some((entry) => entry.provider === current)) return current;
      const preferred =
        models.find((entry) => entry.provider === me.defaultProvider && entry.id === me.defaultModel) ??
        models.find((entry) => entry.provider === me.defaultProvider) ??
        models[0];
      return preferred?.provider ?? "";
    });
    setModelId((current) => {
      const nextProvider =
        (current && models.some((entry) => entry.provider === provider && entry.id === current)
          ? provider
          : null) ??
        me.defaultProvider ??
        models[0]?.provider;
      const match =
        models.find((entry) => entry.provider === nextProvider && entry.id === current) ??
        models.find((entry) => entry.provider === me.defaultProvider && entry.id === me.defaultModel) ??
        models.find((entry) => entry.provider === nextProvider);
      return match?.id ?? "";
    });
  }

  useEffect(() => {
    void refresh().catch((err: unknown) =>
      setError(err instanceof Error ? err.message : "无法加载模型"),
    );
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
    if (!provider || !selected) return;
    setError(null);
    setSaved(false);
    setPending(true);
    try {
      if (apiKey) {
        await rpc.models.connect({
          provider,
          apiKey,
          modelId: selected.id,
          label: selected.providerName ?? provider,
        });
      }
      await rpc.models.setDefault({ provider, modelId: selected.id });
      setApiKey("");
      setSaved(true);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法保存模型");
    } finally {
      setPending(false);
    }
  }

  async function startDeviceSignIn() {
    if (!provider || !selected) return;
    setError(null);
    setSaved(false);
    setOauthPending(true);
    try {
      const started = await rpc.models.beginOAuth({
        provider,
        modelId: selected.id,
        label: selected.providerName ?? provider,
      });
      setOauth({
        verificationUri: started.verificationUri,
        userCode: started.userCode,
      });
      window.open(started.verificationUri, "_blank", "noopener,noreferrer");
      for (let i = 0; i < 180; i += 1) {
        const row = await rpc.models.completeOAuth({ loginId: started.loginId });
        if (row.status === "connected") {
          await rpc.models.setDefault({ provider, modelId: selected.id });
          setOauth(null);
          setSaved(true);
          await refresh();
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

  async function makeDefault(cred: Credential) {
    setError(null);
    setSaved(false);
    try {
      await rpc.models.setDefault({
        provider: cred.provider,
        modelId: cred.defaultModel || selected?.id || cred.provider,
      });
      setSaved(true);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法设为默认");
    }
  }

  async function removeCredential(cred: Credential) {
    setError(null);
    setSaved(false);
    try {
      await rpc.models.remove({ credentialId: cred.id });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除凭据失败");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="text-[17px] font-medium text-[#F1F1F2]">我的模型</div>
        <p className="mt-1 text-[13.5px] text-[#7A7A80]">
          登录后可随时粘贴 API key、用订阅登录，或把已保存凭据设为默认。当前默认：{" "}
          <span className="text-[#C9C9CE]">{meDefault ?? "未设置"}</span>
        </p>
      </div>

      {credentials.length === 0 ? (
        <p className="rounded-[14px] border border-[#202023] bg-[#17171A] px-4 py-4 text-[13.5px] text-[#85858A]">
          还没有个人凭据。下面连接一个服务商，或依赖部署级共享密钥。
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {credentials.map((cred) => (
            <li
              key={cred.id}
              className="flex items-center justify-between gap-3 rounded-[12px] border border-[#232326] bg-[#17171A] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="truncate text-[14px] text-[#ECECEE]">
                  {cred.label}
                  {cred.isDefault ? (
                    <span className="ml-2 rounded-full bg-[rgba(48,162,75,.14)] px-2 py-0.5 text-[11px] text-[#4ECB71]">
                      默认
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-[12px] text-[#6C6C70]">
                  {cred.provider}
                  {cred.defaultModel ? ` / ${cred.defaultModel}` : ""}
                  {cred.hasKey ? " · 已保存密钥" : ""}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                {cred.isDefault ? null : (
                  <button
                    type="button"
                    onClick={() => void makeDefault(cred)}
                    className="rounded-[8px] border border-[#26262A] px-2.5 py-1 text-[12px] text-[#C9C9CE]"
                  >
                    设为默认
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void removeCredential(cred)}
                  className="rounded-[8px] px-2.5 py-1 text-[12px] text-[#FF5364]"
                >
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="搜索服务商和模型"
        className="w-full rounded-[11px] border border-[#26262A] bg-[#17171A] px-3.5 py-2.5 text-[14px] text-[#ECECEE] outline-none"
      />
      <div className="max-h-44 overflow-y-auto rounded-[11px] border border-[#26262A]">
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
              setSaved(false);
            }}
            className={`flex w-full items-center justify-between border-b border-[#202023] px-3.5 py-2.5 text-left last:border-0 ${
              entry.provider === provider ? "bg-[#1A1A1D]" : "hover:bg-[#161618]"
            }`}
          >
            <span className="text-[14.5px] text-[#ECECEE]">
              {entry.providerName ?? entry.provider}
            </span>
            <span className="text-[12px] text-[#85858A]">{providerHint(entry)}</span>
          </button>
        ))}
      </div>

      <label className="block text-sm text-[#85858A]">
        模型
        <select
          value={selected?.id ?? modelId}
          onChange={(e) => setModelId(e.target.value)}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-[#17171A] px-3.5 py-2.5 text-[#ECECEE]"
        >
          {modelsForProvider.map((entry) => (
            <option key={`${entry.provider}:${entry.id}`} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[13px] text-[#85858A]">{selected?.billing}</p>

      {deviceSignIn ? (
        <div>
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
        <label className="block text-sm text-[#85858A]">
          {deviceSignIn ? "或粘贴 API key" : "API key"}
          <input
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="sk-…"
            type="password"
            className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-[#17171A] px-3.5 py-2.5 text-[#ECECEE] outline-none"
          />
        </label>
      ) : deviceSignIn ? null : (
        <p className="text-sm text-[#85858A]">
          该服务商无法在此粘贴 key。如果此部署已配置凭据，可直接设为默认。
        </p>
      )}

      {error ? <p className="text-sm text-[#E65707]">{error}</p> : null}
      {saved ? <p className="text-sm text-[#57B88A]">已保存。</p> : null}

      <div>
        <button
          type="button"
          disabled={pending || oauthPending || !provider}
          onClick={() => void saveModel()}
          className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[14px] text-[#17171A] disabled:opacity-40"
        >
          {pending ? "保存中…" : apiKey ? "保存密钥并设为默认" : "设为我的默认模型"}
        </button>
      </div>
    </div>
  );
}
