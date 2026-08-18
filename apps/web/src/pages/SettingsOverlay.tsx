import { useEffect, useState } from "react";
import { desktopBridge } from "../lib/desktop";
import { rpc } from "../lib/rpc";
import { DeploymentSettingsOverlay } from "./DeploymentSettingsOverlay";
import { GlobalSkillsOverlay } from "./GlobalSkillsOverlay";
import { ModelConnectPanel } from "./ModelConnectPanel";

export type SettingsSection = "models" | "skills" | "deploy" | "account";

const SECTIONS: Array<{
  id: SettingsSection;
  label: string;
  ownerOnly?: boolean;
}> = [
  { id: "models", label: "模型" },
  { id: "skills", label: "全局 Skills" },
  { id: "deploy", label: "部署", ownerOnly: true },
  { id: "account", label: "账号" },
];

export function SettingsOverlay({
  isOwner,
  section,
  onSectionChange,
  onClose,
  onOpenPlugins,
  onSignOut,
}: {
  isOwner: boolean;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onClose: () => void;
  onOpenPlugins: () => void;
  onSignOut: () => void;
}) {
  const visible = SECTIONS.filter((item) => !item.ownerOnly || isOwner);
  const active = visible.some((item) => item.id === section) ? section : "models";

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[rgba(4,4,5,.62)] p-8">
      <div className="flex h-[760px] w-[1080px] max-h-full max-w-full overflow-hidden rounded-[26px] border border-[#232326] bg-[#141416] shadow-[0_40px_90px_rgba(0,0,0,.55)]">
        <aside className="flex w-[220px] shrink-0 flex-col border-r border-[#202023] bg-[#121214]">
          <div className="px-5 pt-6 pb-4">
            <div className="text-[20px] font-medium text-[#F1F1F2]">设置</div>
            <p className="mt-1 text-[12px] text-[#6C6C70]">部署、模型和账号</p>
          </div>
          <nav className="flex flex-1 flex-col gap-0.5 px-2">
            {visible.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSectionChange(item.id)}
                className="rounded-[11px] px-3 py-2.5 text-left text-[14.5px]"
                style={{
                  background: active === item.id ? "#1C1C1F" : "transparent",
                  color: active === item.id ? "#F1F1F2" : "#A8A8AD",
                }}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </aside>
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-end px-5 pt-4">
            <button
              type="button"
              aria-label="关闭设置"
              onClick={onClose}
              className="grid h-8 w-8 place-items-center rounded-full text-[#7A7A80] hover:bg-[#1D1D20] hover:text-[#C9C9CE]"
            >
              ✕
            </button>
          </div>
          <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-7 pb-7">
            {active === "models" ? (
              <div className="flex flex-col gap-10">
                <ModelConnectPanel />
                {isOwner ? (
                  <DeploymentSettingsOverlay
                    embedded
                    onOpenSkills={() => onSectionChange("skills")}
                  />
                ) : null}
              </div>
            ) : null}
            {active === "skills" ? (
              <div className="flex h-full min-h-[560px] flex-col">
                <div className="mb-4">
                  <div className="text-[17px] font-medium text-[#F1F1F2]">全局 Skills</div>
                  <p className="mt-1 text-[13.5px] text-[#7A7A80]">
                    对所有助手生效。查阅完整说明；{isOwner ? "所有者可新增和编辑。" : "仅所有者可以修改。"}
                  </p>
                </div>
                <GlobalSkillsOverlay canEdit={isOwner} embedded />
              </div>
            ) : null}
            {active === "deploy" && isOwner ? <DeploySettingsPanel /> : null}
            {active === "account" ? (
              <AccountSettingsPanel onOpenPlugins={onOpenPlugins} onSignOut={onSignOut} />
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

function DeploySettingsPanel() {
  const desktop = desktopBridge();
  const hostLabel = desktop?.platform === "darwin" ? "这台 Mac" : "这台电脑";
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [computerHost, setComputerHost] = useState<"docker" | "this-mac" | "">("");
  const [canChoose, setCanChoose] = useState(false);
  const [signupsEnabled, setSignupsEnabled] = useState(true);
  const [allowlist, setAllowlist] = useState("");

  useEffect(() => {
    void rpc
      .deployment.get()
      .then((settings) => {
        setComputerHost(settings.computerHost ?? "");
        setCanChoose(settings.canChooseHostComputer);
        setSignupsEnabled(settings.signupsEnabled);
        setAllowlist(settings.signupAllowlist.join(", "));
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "无法加载部署设置"))
      .finally(() => setLoading(false));
  }, []);

  async function save() {
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      await rpc.deployment.update({
        ...(canChoose
          ? { computerHost: computerHost === "this-mac" ? "this-mac" : "docker" }
          : {}),
        signupsEnabled,
        signupAllowlist: allowlist
          .split(/[,;\n]/)
          .map((item) => item.trim())
          .filter(Boolean),
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setPending(false);
    }
  }

  if (loading) return <p className="text-[14px] text-[#85858A]">加载中…</p>;

  return (
    <div className="flex max-w-[640px] flex-col gap-6">
      <div>
        <div className="text-[17px] font-medium text-[#F1F1F2]">运行位置</div>
        <p className="mt-1 text-[13.5px] text-[#7A7A80]">
          Docker 是默认选项：助手使用共享团队电脑。
          {canChoose
            ? ` 也可以让助手在${hostLabel}上以你的账户运行。`
            : " 当前部署未开放本机运行。"}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <label className="flex items-start gap-3 rounded-[12px] border border-[#232326] bg-[#17171A] px-4 py-3">
          <input
            type="radio"
            name="computerHost"
            checked={computerHost !== "this-mac"}
            disabled={!canChoose}
            onChange={() => setComputerHost("docker")}
            className="mt-1 accent-[#ECECEE]"
          />
          <span>
            <span className="block text-[14.5px] text-[#ECECEE]">Docker（推荐）</span>
            <span className="block text-[12.5px] text-[#6C6C70]">Linux 沙箱，助手互不影响</span>
          </span>
        </label>
        <label className="flex items-start gap-3 rounded-[12px] border border-[#232326] bg-[#17171A] px-4 py-3">
          <input
            type="radio"
            name="computerHost"
            checked={computerHost === "this-mac"}
            disabled={!canChoose}
            onChange={() => setComputerHost("this-mac")}
            className="mt-1 accent-[#ECECEE]"
          />
          <span>
            <span className="block text-[14.5px] text-[#ECECEE]">使用{hostLabel}</span>
            <span className="block text-[12.5px] text-[#6C6C70]">
              以你的账户跑 shell，可访问主目录。请勿在共享服务器上开启。
            </span>
          </span>
        </label>
      </div>

      <div>
        <div className="text-[17px] font-medium text-[#F1F1F2]">注册策略</div>
        <p className="mt-1 text-[13.5px] text-[#7A7A80]">
          开关写入数据库后立即生效，无需重启。留空允许名单表示不限制邮箱。
        </p>
      </div>
      <label className="flex items-center gap-3 text-[14.5px] text-[#ECECEE]">
        <input
          type="checkbox"
          checked={signupsEnabled}
          onChange={(e) => setSignupsEnabled(e.target.checked)}
          className="h-4 w-4 accent-[#ECECEE]"
        />
        允许新用户注册
      </label>
      <label className="block text-sm text-[#85858A]">
        邮箱允许名单（逗号分隔，可写 @domain.com）
        <textarea
          value={allowlist}
          onChange={(e) => setAllowlist(e.target.value)}
          rows={3}
          placeholder="alice@example.com, @company.com"
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-[#17171A] px-3.5 py-2.5 text-[14px] text-[#ECECEE] outline-none"
        />
      </label>

      {error ? <p className="text-sm text-[#E65707]">{error}</p> : null}
      {saved ? <p className="text-sm text-[#57B88A]">已保存。</p> : null}
      <button
        type="button"
        disabled={pending}
        onClick={() => void save()}
        className="self-start rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[14px] text-[#17171A] disabled:opacity-40"
      >
        {pending ? "保存中…" : "保存部署设置"}
      </button>
    </div>
  );
}

function AccountSettingsPanel({
  onOpenPlugins,
  onSignOut,
}: {
  onOpenPlugins: () => void;
  onSignOut: () => void;
}) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [host, setHost] = useState<string>("—");
  const [usage, setUsage] = useState<{
    inputTokens: number;
    outputTokens: number;
    runs: number;
  } | null>(null);

  useEffect(() => {
    void Promise.all([rpc.me(), rpc.usage.summary()])
      .then(([me, summary]) => {
        setEmail(me.email);
        setName(me.name);
        setHost(
          me.computerHost === "this-mac"
            ? "这台电脑"
            : me.computerHost === "docker"
              ? "Docker"
              : "未选择",
        );
        setUsage(summary);
      })
      .catch(() => undefined);
  }, []);

  return (
    <div className="flex max-w-[520px] flex-col gap-6">
      <div>
        <div className="text-[17px] font-medium text-[#F1F1F2]">账号</div>
        <p className="mt-1 text-[13.5px] text-[#7A7A80]">
          {name || "用户"} · {email || "…"}
        </p>
      </div>
      <div className="rounded-[14px] border border-[#232326] bg-[#17171A] px-4 py-4">
        <div className="text-[13px] text-[#85858A]">用量</div>
        <div className="mt-2 text-[15px] text-[#ECECEE]">
          {usage
            ? `${usage.runs} 次运行 · ${usage.inputTokens + usage.outputTokens} tokens`
            : "加载中…"}
        </div>
        {usage ? (
          <div className="mt-1 text-[12.5px] text-[#6C6C70]">
            输入 {usage.inputTokens} · 输出 {usage.outputTokens}
          </div>
        ) : null}
      </div>
      <div className="rounded-[14px] border border-[#232326] bg-[#17171A] px-4 py-4">
        <div className="text-[13px] text-[#85858A]">助手运行位置</div>
        <div className="mt-2 text-[15px] text-[#ECECEE]">{host}</div>
        <p className="mt-1 text-[12.5px] text-[#6C6C70]">所有者可在「部署」中更改。</p>
      </div>
      <button
        type="button"
        onClick={onOpenPlugins}
        className="self-start text-[14px] text-[#C9C9CE] hover:text-white"
      >
        管理插件 →
      </button>
      <button
        type="button"
        onClick={onSignOut}
        className="self-start rounded-[11px] border border-[#26262A] px-5 py-2.5 text-[14px] text-[#ECECEE]"
      >
        退出登录
      </button>
    </div>
  );
}
