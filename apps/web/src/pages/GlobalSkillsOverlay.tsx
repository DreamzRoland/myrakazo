import { useEffect, useState } from "react";
import { rpc } from "../lib/rpc";

type SkillItem = {
  id: string;
  name: string;
  description: string;
  content: string;
};

export function GlobalSkillsOverlay({
  canEdit,
  onClose,
  embedded = false,
}: {
  canEdit: boolean;
  onClose?: () => void;
  embedded?: boolean;
}) {
  const [items, setItems] = useState<SkillItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const selected = items.find((item) => item.id === selectedId) ?? null;

  async function refresh() {
    const rows = await rpc.capabilities.list({ kind: "skill", scope: "deployment" });
    const next = rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: String(row.config.description ?? ""),
      content: String(row.config.content ?? ""),
    }));
    setItems(next);
    setSelectedId((current) => current ?? next[0]?.id ?? null);
  }

  useEffect(() => {
    void refresh().catch((err: unknown) =>
      setError(err instanceof Error ? err.message : "无法加载全局 Skills"),
    );
  }, []);

  function startCreate() {
    setEditing(true);
    setSelectedId(null);
    setName("");
    setDescription("");
    setContent("");
    setError(null);
  }

  function startEdit(item: SkillItem) {
    setEditing(true);
    setSelectedId(item.id);
    setName(item.name);
    setDescription(item.description);
    setContent(item.content);
    setError(null);
  }

  async function save() {
    setPending(true);
    setError(null);
    try {
      if (selectedId && items.some((item) => item.id === selectedId)) {
        await rpc.capabilities.update({
          id: selectedId,
          description,
          content,
        });
      } else {
        const created = await rpc.capabilities.install({
          kind: "skill",
          name,
          source: "local",
          description,
          content,
          scope: "deployment",
          config: {},
        });
        setSelectedId(created.id);
      }
      setEditing(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setPending(false);
    }
  }

  const body = (
        <div className={`flex min-h-0 flex-1 gap-0 ${embedded ? "" : "mt-5 border-t border-[#202023]"}`}>
          <aside className="flex w-[300px] shrink-0 flex-col border-r border-[#202023]">
            <div className="flex items-center justify-between px-5 py-3">
              <span className="text-[13px] text-[#85858A]">{items.length} 条</span>
              {canEdit ? (
                <button
                  type="button"
                  onClick={startCreate}
                  className="text-[13px] text-[#C9C9CE] hover:text-white"
                >
                  + 新建
                </button>
              ) : null}
            </div>
            <div className="rk-scroll flex-1 overflow-y-auto px-2 pb-3">
              {items.length === 0 ? (
                <p className="px-3 py-6 text-[13px] text-[#6C6C70]">还没有全局 skill。</p>
              ) : (
                items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setSelectedId(item.id);
                      setError(null);
                    }}
                    className="mb-1 w-full rounded-[11px] px-3 py-2.5 text-left"
                    style={{ background: selectedId === item.id ? "#1C1C1F" : "transparent" }}
                  >
                    <div className="truncate text-[14.5px] text-[#ECECEE]">/{item.name}</div>
                    <div className="truncate text-[12px] text-[#6C6C70]">{item.description}</div>
                  </button>
                ))
              )}
            </div>
          </aside>

          <section className="rk-scroll min-w-0 flex-1 overflow-y-auto px-7 py-5">
            {editing && canEdit ? (
              <div className="flex flex-col gap-3">
                <label className="text-[13px] text-[#85858A]">
                  名称（小写 slug）
                  <input
                    value={name}
                    disabled={Boolean(selectedId)}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="code-review"
                    className="mt-1.5 w-full rounded-[11px] border border-[#26262A] bg-[#17171A] px-3.5 py-2.5 text-[14px] text-[#ECECEE] outline-none disabled:opacity-50"
                  />
                </label>
                <label className="text-[13px] text-[#85858A]">
                  描述（模型何时使用）
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="mt-1.5 w-full rounded-[11px] border border-[#26262A] bg-[#17171A] px-3.5 py-2.5 text-[14px] text-[#ECECEE] outline-none"
                  />
                </label>
                <label className="text-[13px] text-[#85858A]">
                  完整说明
                  <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    rows={16}
                    className="mt-1.5 w-full rounded-[11px] border border-[#26262A] bg-[#17171A] px-3.5 py-2.5 font-mono text-[13px] text-[#ECECEE] outline-none"
                  />
                </label>
                {error ? <p className="text-sm text-[#E65707]">{error}</p> : null}
                <div className="flex gap-3">
                  <button
                    type="button"
                    disabled={pending || !content.trim() || (!selectedId && !name.trim())}
                    onClick={() => void save()}
                    className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[14px] text-[#17171A] disabled:opacity-40"
                  >
                    {pending ? "保存中…" : "保存"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setError(null);
                    }}
                    className="rounded-[11px] border border-[#26262A] px-5 py-2.5 text-[14px] text-[#ECECEE]"
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : selected ? (
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[22px] font-medium text-[#F1F1F2]">/{selected.name}</div>
                    <p className="mt-1 text-[14px] text-[#85858A]">{selected.description}</p>
                  </div>
                  {canEdit ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => startEdit(selected)}
                        className="rounded-[9px] border border-[#26262A] px-3 py-1.5 text-[13px] text-[#C9C9CE]"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void rpc.capabilities
                            .remove({ id: selected.id })
                            .then(() => {
                              setSelectedId(null);
                              return refresh();
                            })
                            .catch((err: unknown) =>
                              setError(err instanceof Error ? err.message : "删除失败"),
                            )
                        }
                        className="rounded-[9px] border border-[#26262A] px-3 py-1.5 text-[13px] text-[#FF5364]"
                      >
                        删除
                      </button>
                    </div>
                  ) : null}
                </div>
                {error ? <p className="mt-3 text-sm text-[#E65707]">{error}</p> : null}
                <pre className="mt-5 whitespace-pre-wrap rounded-[14px] border border-[#202023] bg-[#101012] px-4 py-4 font-mono text-[13px] leading-relaxed text-[#D6D6DA]">
                  {selected.content || "（无正文）"}
                </pre>
                <p className="mt-3 text-[12px] text-[#6C6C70]">
                  对话中输入 /{selected.name} 可显式调用。
                </p>
              </div>
            ) : (
              <p className="pt-10 text-[14px] text-[#6C6C70]">选择左侧一条 skill 查看完整说明。</p>
            )}
          </section>
        </div>
  );

  if (embedded) {
    return <div className="flex min-h-0 flex-1 flex-col">{body}</div>;
  }

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[rgba(4,4,5,.62)] p-10">
      <div className="flex h-[760px] w-[1080px] max-w-full flex-col overflow-hidden rounded-[26px] border border-[#232326] bg-[#141416] shadow-[0_40px_90px_rgba(0,0,0,.55)]">
        <div className="flex items-start justify-between px-8 pt-7">
          <div>
            <div className="text-2xl font-medium text-[#F1F1F2]">全局 Skills</div>
            <p className="mt-1 text-[13.5px] text-[#7A7A80]">
              对所有助手生效。查阅完整说明；{canEdit ? "所有者可新增和编辑。" : "仅所有者可以修改。"}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭全局 Skills"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full text-[#7A7A80] hover:bg-[#1D1D20] hover:text-[#C9C9CE]"
          >
            ✕
          </button>
        </div>
        {body}
      </div>
    </div>
  );
}
