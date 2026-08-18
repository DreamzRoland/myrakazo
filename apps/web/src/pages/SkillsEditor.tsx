import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";

type SkillRow = {
  id: string;
  name: string;
  config: Record<string, unknown>;
};

export function SkillsEditor({
  scope,
  botId,
}: {
  scope: "deployment" | "bot";
  botId?: string;
}) {
  const [rows, setRows] = useState<SkillRow[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function refresh() {
    const items = await rpc.capabilities.list({
      kind: "skill",
      ...(botId ? { botId } : {}),
    });
    const filtered = items.filter((item) => {
      const itemScope = item.config.scope === "bot" ? "bot" : "deployment";
      if (scope === "deployment") return itemScope === "deployment";
      return itemScope === "bot" && item.config.botId === botId;
    });
    setRows(filtered.map((item) => ({ id: item.id, name: item.name, config: item.config })));
  }

  useEffect(() => {
    void refresh().catch(() => undefined);
  }, [scope, botId]);

  async function add() {
    setError(null);
    setPending(true);
    try {
      await rpc.capabilities.install({
        kind: "skill",
        name,
        source: "local",
        description,
        content,
        scope,
        botId,
        config: {},
      });
      setName("");
      setDescription("");
      setContent("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存 skill 失败");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-5 rounded-[14px] border border-[#232326] bg-[#17171A] p-3">
      <div className="text-[14px] font-medium text-[#ECECEE]">
        Skills{scope === "deployment" ? "（部署级，所有助手可用）" : "（仅此助手）"}
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-[#6C6C70]">
        保存为 SKILL.md，对话时会同步到助手电脑的 skills/ 目录。模型按描述决定是否用
        read_file 读取完整说明。
      </p>
      {rows.length === 0 ? (
        <p className="mt-3 text-[13px] text-[#85858A]">还没有 skill。</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex items-start justify-between gap-2 rounded-[10px] border border-[#202023] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="truncate text-[13.5px] text-[#ECECEE]">{row.name}</div>
                <div className="truncate text-[12px] text-[#6C6C70]">
                  {String(row.config.description ?? "")}
                </div>
              </div>
              <button
                type="button"
                className="shrink-0 text-[12px] text-[#FF5364]"
                onClick={() =>
                  void rpc.capabilities
                    .remove({ id: row.id })
                    .then(() => refresh())
                    .catch((err: unknown) =>
                      setError(err instanceof Error ? err.message : "删除失败"),
                    )
                }
              >
                删除
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="name（小写 slug，如 code-review）"
        className="mt-3 w-full rounded-[9px] border border-[#26262A] bg-[#131316] px-3 py-2 text-[13px] text-[#ECECEE] outline-none"
      />
      <input
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="何时使用这条 skill（给模型看的描述）"
        className="mt-2 w-full rounded-[9px] border border-[#26262A] bg-[#131316] px-3 py-2 text-[13px] text-[#ECECEE] outline-none"
      />
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder={"# 完整说明\n步骤、约束、输出格式…"}
        rows={5}
        className="mt-2 w-full rounded-[9px] border border-[#26262A] bg-[#131316] px-3 py-2 font-mono text-[12.5px] text-[#ECECEE] outline-none"
      />
      {error ? <p className="mt-2 text-[12.5px] text-[#E65707]">{error}</p> : null}
      <button
        type="button"
        disabled={pending || !name.trim() || !content.trim()}
        onClick={() => void add()}
        className="mt-2 rounded-[9px] bg-[#F1F1EF] px-3 py-1.5 text-[13px] text-[#17171A] disabled:opacity-40"
      >
        {pending ? "保存中…" : "添加 Skill"}
      </button>
    </div>
  );
}
