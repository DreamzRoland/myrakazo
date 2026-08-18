import { useEffect, useState } from "react";
import { desktopBridge } from "../lib/desktop";
import { rpc } from "../lib/rpc";

export function HostComputerPrompt() {
  const desktop = desktopBridge();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mac = desktop?.platform === "darwin";
  const hostLabel = mac ? "这台 Mac" : "这台电脑";

  useEffect(() => {
    if (!desktop) return;
    void rpc
      .me()
      .then((me) => {
        if (me.canChooseHostComputer && me.computerHost == null) setOpen(true);
      })
      .catch(() => undefined);
  }, [desktop]);

  if (!open) return null;

  async function choose(computerHost: "docker" | "this-mac") {
    setPending(true);
    setError(null);
    try {
      await rpc.deployment.update({ computerHost });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法保存该选择");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-[#050506]/80 px-6">
      <div className="w-[440px] rounded-[20px] border border-[#26262A] bg-[#121214] p-6">
        <h2 className="text-[22px] font-medium text-[#F1F1F2]">助手应该在哪里运行？</h2>
        <p className="mt-2 text-[14px] leading-relaxed text-[#85858A]">
          Docker 是默认选项：助手使用共享团队电脑。
          {mac
            ? " 如果让助手在这台 Mac 上运行，macOS 不会请求额外权限——它们以你的身份运行。"
            : ` 如果让助手在${hostLabel}上运行，你的系统不会请求额外权限——它们以你的身份运行。`}
        </p>
        {error ? <p className="mt-3 text-sm text-[#E65707]">{error}</p> : null}
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => void choose("docker")}
            className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[#17171A] disabled:opacity-40"
          >
            Docker（推荐）
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void choose("this-mac")}
            className="rounded-[11px] border border-[#26262A] px-5 py-2.5 text-[#ECECEE] disabled:opacity-40"
          >
            使用{hostLabel}
          </button>
        </div>
        <p className="mt-3 text-[12px] leading-relaxed text-[#6C6C70]">
          {mac ? "这台 Mac" : "这台电脑"}会以你的账户运行 shell 命令，包括访问你主目录中的文件。请勿在共享或公共服务器上开启此选项。
        </p>
      </div>
    </div>
  );
}
