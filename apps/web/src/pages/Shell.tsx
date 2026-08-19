import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type {
  Bot,
  ComputerMode,
  ComputerStatus,
  ProductEvent,
  Routine,
  ThreadMessage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import {
  abortableDelay,
  cronFromPreset,
  defaultCronPreset,
  formatCron,
  isActive,
  presetFromCron,
} from "@rakazo/core";
import { BotAvatar, Button } from "@rakazo/ui-web";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { authClient } from "../lib/auth";
import { rpc } from "../lib/rpc";
import {
  isComputerStatusEvent,
  mergeThreadSnapshot,
  prependThreadMessagePage,
  reduceComputerStatus,
  reduceThreadSnapshot,
} from "../lib/thread-events";
import { BotContextMenu, type ContextMenuPosition } from "./BotContextMenu";
import { HostComputerPrompt } from "./HostComputerPrompt";
import { PluginsOverlay } from "./PluginsOverlay";
import { SettingsOverlay, type SettingsSection } from "./SettingsOverlay";
import { SkillsEditor } from "./SkillsEditor";
import { RoutineSchedule } from "./RoutineSchedule";
import { WindowChrome } from "./WindowChrome";

const SETTINGS_SECTIONS = new Set<SettingsSection>(["models", "skills", "deploy", "account"]);

function settingsFromSearch(value: string | null): SettingsSection | null {
  if (value && SETTINGS_SECTIONS.has(value as SettingsSection)) return value as SettingsSection;
  return null;
}

type Panel = "computer" | "settings" | "routine" | "create" | null;

export function ShellPage() {
  const { botId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const session = authClient.useSession();
  const [bots, setBots] = useState<Bot[]>([]);
  const [archivedBots, setArchivedBots] = useState<Bot[]>([]);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [snapshot, setSnapshot] = useState<ThreadSnapshot | null>(null);
  const [draft, setDraft] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [computer, setComputer] = useState<ComputerStatus | null>(null);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [composerMenuOpen, setComposerMenuOpen] = useState(false);
  const [slashSkills, setSlashSkills] = useState<
    Array<{ name: string; description: string; content: string }>
  >([]);
  const [slashIndex, setSlashIndex] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(() =>
    settingsFromSearch(searchParams.get("settings")),
  );
  const [botMenu, setBotMenu] = useState<{
    botId: string;
    position: ContextMenuPosition;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Bot | null>(null);
  const [booting, setBooting] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [routineDraft, setRoutineDraft] = useState({
    name: "",
    prompt: "",
    schedule: defaultCronPreset(),
  });
  const [screenUrl, setScreenUrl] = useState<string | null>(null);
  const [computerOpen, setComputerOpen] = useState(false);
  const autoBooted = useRef<string | null>(null);
  const expandedHistoryThread = useRef<string | null>(null);
  const messageScroll = useRef<HTMLDivElement>(null);
  const manuallyUnread = useRef(new Set<string>());
  const computerVisible = useRef(false);
  computerVisible.current = panel === "computer" || computerOpen;

  const active = bots.find((b) => b.id === botId) ?? bots[0];
  const activeBotId = useRef<string | undefined>(active?.id);
  activeBotId.current = active?.id;
  const screenRequest = useRef(0);
  useEffect(() => {
    void rpc
      .me()
      .then((me) => setIsOwner(me.isDeploymentOwner))
      .catch(() => undefined);
  }, []);

  function openSettings(section: SettingsSection = "models") {
    setSettingsSection(section);
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("settings", section);
        return next;
      },
      { replace: true },
    );
  }

  function closeSettings() {
    setSettingsSection(null);
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("settings");
        return next;
      },
      { replace: true },
    );
  }

  const contextBot = botMenu ? bots.find((bot) => bot.id === botMenu.botId) : undefined;
  const closeBotMenu = useCallback(() => setBotMenu(null), []);
  const updateBotUnread = useCallback((id: string, unread: boolean) => {
    setBots((current) => {
      const bot = current.find((candidate) => candidate.id === id);
      if (!bot || bot.unread === unread) return current;
      return current.map((candidate) =>
        candidate.id === id ? { ...candidate, unread } : candidate,
      );
    });
  }, []);
  const markBotRead = useCallback(
    async (id: string) => {
      await rpc.threads.markRead({ botId: id });
      manuallyUnread.current.delete(id);
      updateBotUnread(id, false);
    },
    [updateBotUnread],
  );
  const markBotUnread = useCallback(
    async (id: string) => {
      manuallyUnread.current.add(id);
      try {
        await rpc.threads.markUnread({ botId: id });
      } catch (err) {
        manuallyUnread.current.delete(id);
        throw err;
      }
      updateBotUnread(id, true);
    },
    [updateBotUnread],
  );
  // A bot the user marked unread by hand stays unread until they open it again,
  // otherwise the auto-read below would undo the action on the next window focus.
  const markBotReadIfVisible = useCallback(
    (id: string) => {
      if (manuallyUnread.current.has(id)) return;
      if (document.visibilityState === "visible" && document.hasFocus()) {
        void markBotRead(id).catch(() => undefined);
      }
    },
    [markBotRead],
  );

  async function refreshBots(includeArchived = false) {
    const [list, archived] = await Promise.all([
      rpc.bots.list(),
      includeArchived ? rpc.bots.listArchived() : Promise.resolve(null),
    ]);
    setBots(list);
    if (archived) setArchivedBots(archived);
    if (includeArchived && list.length === 0 && archived?.length === 0) {
      navigate("/onboarding", { replace: true });
      return;
    }
    if (!botId || !list.some((bot) => bot.id === botId)) {
      navigate(list[0] ? `/app/${list[0].id}` : "/app", { replace: true });
    }
  }

  async function refreshThread(id: string) {
    const scrollElement = messageScroll.current;
    const stickToEnd =
      !scrollElement ||
      scrollElement.scrollHeight - scrollElement.scrollTop - scrollElement.clientHeight < 80;
    const snap = await rpc.threads.get({ botId: id });
    setSnapshot((prev) =>
      mergeThreadSnapshot(prev, snap, expandedHistoryThread.current === snap.threadId),
    );
    setComputer(snap.computer);
    const routines = await rpc.routines.list({ botId: id });
    setRoutines(routines);
    await refreshComputerScreen(id);
    if (stickToEnd) {
      window.requestAnimationFrame(() => {
        const element = messageScroll.current;
        if (element) element.scrollTop = element.scrollHeight;
      });
    }
    return snap;
  }

  async function refreshComputerScreen(id: string) {
    if (!computerVisible.current) return;
    const request = ++screenRequest.current;
    const screen = await rpc.computer.screenUrl({ botId: id }).catch(() => ({ url: null }));
    if (
      request !== screenRequest.current ||
      activeBotId.current !== id ||
      !computerVisible.current
    ) {
      return;
    }
    if (!screen.url) {
      setScreenUrl(null);
      return;
    }
    // 冷启动竞态修复：电脑容器刚启动时 noVNC 尚未就绪，代理会返回错误页且
    // iframe 不会自动重试。轮询到代理可访问后再挂载 iframe（超时则照常挂载）。
    const resolved = embeddableScreenUrl(screen.url);
    setScreenUrl(null);
    await waitForScreenReady(resolved ?? screen.url, () =>
      request === screenRequest.current && activeBotId.current === id && computerVisible.current
    );
    if (request !== screenRequest.current || activeBotId.current !== id || !computerVisible.current) {
      return;
    }
    setScreenUrl(screen.url);
  }

  async function loadOlderMessages() {
    if (!active || snapshot?.olderCursor == null || loadingOlder) return;
    const scrollElement = messageScroll.current;
    const previousHeight = scrollElement?.scrollHeight ?? 0;
    setLoadingOlder(true);
    try {
      const page = await rpc.threads.messages({
        botId: active.id,
        before: snapshot.olderCursor,
      });
      expandedHistoryThread.current = page.threadId;
      setSnapshot((prev) => prependThreadMessagePage(prev, page));
      window.requestAnimationFrame(() => {
        const element = messageScroll.current;
        if (element) element.scrollTop += element.scrollHeight - previousHeight;
      });
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    void refreshBots(true);
    const poll = window.setInterval(() => void refreshBots().catch(() => undefined), 4000);
    return () => window.clearInterval(poll);
  }, []);

  useEffect(() => {
    if (!active) return;
    // Opening a bot clears the manual unread flag so it can auto-read again.
    manuallyUnread.current.delete(active.id);
    const markVisibleBotRead = () => {
      markBotReadIfVisible(active.id);
    };
    markVisibleBotRead();
    window.addEventListener("focus", markVisibleBotRead);
    document.addEventListener("visibilitychange", markVisibleBotRead);
    return () => {
      window.removeEventListener("focus", markVisibleBotRead);
      document.removeEventListener("visibilitychange", markVisibleBotRead);
    };
  }, [active?.id, markBotReadIfVisible]);

  useEffect(() => {
    if (!active) return;
    screenRequest.current += 1;
    setScreenUrl(null);
    expandedHistoryThread.current = null;
    const abort = new AbortController();
    void (async () => {
      const snap = await refreshThread(active.id).catch(() => null);
      if (abort.signal.aborted) return;
      let cursor = snap?.cursor ?? -1;
      let retryMs = 250;
      while (!abort.signal.aborted) {
        try {
          const events = await rpc.threads.subscribe(
            { botId: active.id, cursor },
            { signal: abort.signal },
          );
          for await (const event of events) {
            if (abort.signal.aborted) break;
            cursor = Math.max(cursor, event.seq);
            retryMs = 250;
            applyThreadEvent(event, setSnapshot, setComputer);
            if (event.type === "bot.archived") {
              void refreshBots(true).catch(() => undefined);
            } else if (
              event.type === "bot.spawned" ||
              event.type === "bot.deleted" ||
              event.type === "run.completed"
            ) {
              void refreshBots().catch(() => undefined);
            }
            if (event.type === "thread.message.created") {
              const blocks = (event.payload.blocks as Array<{ kind?: string }>) ?? [];
              if (blocks.some((block) => block.kind === "child_bot")) {
                void refreshBots().catch(() => undefined);
              }
              if (event.payload.role === "bot") markBotReadIfVisible(active.id);
            }
            if (event.type === "run.completed") {
              void refreshThread(active.id).catch(() => undefined);
            } else if (isComputerStatusEvent(event)) {
              void refreshComputerScreen(active.id).catch(() => undefined);
            }
          }
        } catch {
          // The durable cursor below makes reconnects safe after a transient network failure.
        }
        if (abort.signal.aborted) break;
        await refreshThread(active.id).catch(() => null);
        await abortableDelay(retryMs, abort.signal);
        retryMs = Math.min(retryMs * 2, 5_000);
      }
    })();
    return () => {
      abort.abort();
    };
  }, [active?.id, markBotReadIfVisible]);

  const filtered = useMemo(() => {
    const match = bots.filter((b) =>
      `${b.name} ${b.preview}`.toLowerCase().includes(query.toLowerCase()),
    );
    const roots = match.filter(
      (bot) => !bot.parentBotId || !match.some((candidate) => candidate.id === bot.parentBotId),
    );
    const ordered: Bot[] = [];
    for (const root of roots) {
      ordered.push(root);
      ordered.push(...match.filter((bot) => bot.parentBotId === root.id));
    }
    return ordered;
  }, [bots, query]);
  const answerableAskMessageId = latestAnswerableAskMessageId(snapshot);
  const slashQuery = parseSlashQuery(draft);
  const slashMatches = useMemo(() => {
    if (!slashQuery) return [];
    const q = slashQuery.name.toLowerCase();
    return slashSkills.filter((skill) => skill.name.startsWith(q) || skill.name.includes(q));
  }, [slashQuery, slashSkills]);

  useEffect(() => {
    if (!active) {
      setSlashSkills([]);
      return;
    }
    void rpc.capabilities
      .list({ kind: "skill", botId: active.id })
      .then((items) =>
        setSlashSkills(
          items.map((item) => ({
            name: item.name,
            description: String(item.config.description ?? ""),
            content: String(item.config.content ?? ""),
          })),
        ),
      )
      .catch(() => setSlashSkills([]));
  }, [active?.id]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery?.name, slashMatches.length]);

  async function send() {
    if (!active || !draft.trim()) return;
    const text = expandSlashSkill(draft, slashSkills) ?? draft;
    setDraft("");
    await rpc.threads.send({ botId: active.id, text });
    await refreshThread(active.id);
  }

  async function uploadFiles(files: FileList | File[]) {
    if (!active) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploadError(null);
    setUploading(true);
    try {
      const notes: string[] = [];
      for (const file of list) {
        if (file.size > 20 * 1024 * 1024) {
          throw new Error(`${file.name} 超过 20MB 上限`);
        }
        const buffer = new Uint8Array(await file.arrayBuffer());
        const uploaded = await rpc.artifacts.upload({
          botId: active.id,
          name: file.name,
          mimeType: file.type || undefined,
          contentBase64: bytesToBase64(buffer),
        });
        notes.push(`- ${uploaded.name} → ${uploaded.workspacePath}`);
      }
      const block = `已上传附件到助手电脑：\n${notes.join("\n")}`;
      setDraft((prev) => (prev.trim() ? `${prev.trim()}\n\n${block}` : block));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function createBot(input: {
    name: string;
    title: string;
    description: string;
    computerMode: ComputerMode;
  }) {
    const bot = await rpc.bots.create({
      name: input.name.trim(),
      title: input.title,
      description: input.description,
      instructions: input.description,
      notifyOnFinish: true,
      computerMode: input.computerMode,
    });
    await refreshBots();
    navigate(`/app/${bot.id}`);
    setPanel(null);
  }

  async function bootComputer({
    takeControl,
    overlay,
    force = false,
  }: {
    takeControl: boolean;
    overlay: boolean;
    force?: boolean;
  }) {
    if (!active) return;
    const needsBoot = force || computer?.state !== "running" || !screenUrl;
    if (overlay && needsBoot) setBooting(true);
    try {
      if (needsBoot) await rpc.computer.boot({ botId: active.id });
      if (takeControl) await rpc.computer.takeover({ botId: active.id });
      await refreshThread(active.id);
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    if (panel !== "computer") {
      autoBooted.current = null;
      return;
    }
    if (!active) return;
    if (computer?.state === "booting" || computer?.state === "suspended") return;
    if (autoBooted.current === active.id && computer?.state === "running" && screenUrl) return;
    autoBooted.current = active.id;
    void bootComputer({
      takeControl: false,
      overlay: computer?.state !== "running",
      force: true,
    });
  }, [panel, active?.id, computer?.state, screenUrl]);

  useEffect(() => {
    setComputerOpen(false);
  }, [active?.id]);

  useEffect(() => {
    if (!computerOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setComputerOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [computerOpen]);

  useEffect(() => {
    if ((panel !== "computer" && !computerOpen) || !active || computer?.state !== "running") return;
    const ping = () => void rpc.computer.heartbeat({ botId: active.id }).catch(() => undefined);
    ping();
    const timer = window.setInterval(ping, 60_000);
    return () => window.clearInterval(timer);
  }, [panel, computerOpen, active?.id, computer?.state]);

  async function openComputer() {
    if (!active) return;
    const needsTakeover = computer?.controlHolder !== "user";
    await bootComputer({
      takeControl: needsTakeover,
      overlay: needsTakeover || computer?.state !== "running",
      force: computer?.state !== "running",
    });
    setComputerOpen(true);
  }

  async function releaseComputer() {
    if (!active) return;
    setComputerOpen(false);
    await rpc.computer.release({ botId: active.id }).catch(() => undefined);
    await refreshThread(active.id);
  }

  const embeddedScreenUrl = embeddableScreenUrl(screenUrl);

  const userName = session.data?.user.name ?? "你";
  const initials = userName
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="relative flex h-full min-w-0 overflow-hidden bg-[#050506] text-[#DFDFE2]">
      <HostComputerPrompt />
      <aside className="flex w-[316px] shrink-0 flex-col border-r border-[#171719] bg-[#0B0B0C]">
        <div className="app-drag flex items-center justify-between px-[18px] pb-3 pt-4">
          <WindowChrome />
          <button
            type="button"
            onClick={() => setPanel("create")}
            className="app-no-drag text-[21px] text-[#7A7A80] hover:text-[#C9C9CE]"
            title="新建助手"
          >
            +
          </button>
        </div>
        <div className="mx-3.5 mb-3 flex items-center gap-2.5 rounded-xl border border-[#202023] bg-[#141416] px-3 py-2 text-[14px] text-[#6C6C70]">
          <span>⌕</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索"
            className="w-full bg-transparent outline-none"
          />
        </div>
        <div className="rk-scroll flex flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2.5">
          {filtered.map((bot) => (
            <button
              key={bot.id}
              type="button"
              onClick={() => navigate(`/app/${bot.id}`)}
              onContextMenu={(event) => {
                event.preventDefault();
                setBotMenu({ botId: bot.id, position: { x: event.clientX, y: event.clientY } });
              }}
              className="flex gap-3 rounded-xl px-2.5 py-[11px] text-left"
              style={{
                background: active?.id === bot.id ? "#161618" : "transparent",
                paddingLeft: bot.parentBotId ? 22 : undefined,
              }}
            >
              <BotAvatar color={bot.color} size={38} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`text-[15px] text-[#ECECEE] ${
                      bot.unread ? "font-semibold" : "font-medium"
                    }`}
                  >
                    {bot.name}
                    {bot.unread ? <span className="sr-only"> (未读)</span> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-[#6C6C70]">
                    {bot.status === "idle" ? "" : statusLabel(bot.status)}
                    {bot.unread ? (
                      <span
                        aria-hidden="true"
                        className="inline-block h-2 w-2 rounded-full bg-[#8B5CF6]"
                      />
                    ) : null}
                  </span>
                </div>
                <div
                  className={`mt-0.5 truncate text-[13.5px] ${
                    bot.unread ? "font-medium text-[#C9C9CE]" : "text-[#85858A]"
                  }`}
                >
                  {bot.preview || bot.title}
                </div>
              </div>
            </button>
          ))}
          {archivedBots.length > 0 ? (
            <div className="mt-2 border-t border-[#202023] pt-2">
              <button
                type="button"
                aria-expanded={archivedOpen}
                onClick={() => setArchivedOpen((open) => !open)}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13.5px] text-[#85858A] hover:bg-[#131315]"
              >
                <span>已归档</span>
                <span>{archivedBots.length}</span>
              </button>
              {archivedOpen
                ? archivedBots.map((bot) => (
                    <div key={bot.id} className="flex items-center gap-2 rounded-lg px-2.5 py-2">
                      <BotAvatar color={bot.color} size={28} />
                      <span className="min-w-0 flex-1 truncate text-[14px] text-[#A8A8AD]">
                        {bot.name}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void rpc.bots.restore({ botId: bot.id }).then(() => refreshBots(true))
                        }
                        className="text-[12.5px] text-[#C9C9CE] hover:text-white"
                      >
                        还原
                      </button>
                      <button
                        type="button"
                        aria-label={`删除 ${bot.name}`}
                        onClick={() => setDeleteTarget(bot)}
                        className="text-[12.5px] text-[#FF5364]"
                      >
                        删除
                      </button>
                    </div>
                  ))
                : null}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => setPluginsOpen(true)}
          className="mx-3 mb-1 flex items-center gap-3 rounded-[11px] px-2.5 py-2 hover:bg-[#131315]"
        >
          <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-[#17171A] text-[#9A9AA0]">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 7h3a1 1 0 0 0 1-1 1.5 1.5 0 1 1 3 0 1 1 0 0 0 1 1h3v3a1 1 0 0 0 1 1 1.5 1.5 0 1 1 0 3 1 1 0 0 0-1 1v3h-3a1 1 0 0 0-1 1 1.5 1.5 0 1 1-3 0 1 1 0 0 0-1-1H4v-3a1 1 0 0 0-1-1 1.5 1.5 0 1 1 0-3 1 1 0 0 0 1-1z" />
            </svg>
          </span>
          <span className="text-[14.5px] text-[#C9C9CE]">插件</span>
        </button>
        <div className="relative">
          {menuOpen ? (
            <div className="absolute bottom-14 left-3 right-3 rounded-2xl border border-[#2A2A2F] bg-[#1A1A1D] p-2 shadow-[0_22px_50px_rgba(0,0,0,.55)]">
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 hover:bg-[#232327]"
                onClick={() => {
                  setMenuOpen(false);
                  openSettings("models");
                }}
              >
                <span className="text-[#9A9AA0]">⚙</span>
                <span className="flex-1 text-left text-[14.5px] text-[#ECECEE]">设置</span>
              </button>
              <button
                type="button"
                onClick={() => void authClient.signOut().then(() => navigate("/"))}
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 hover:bg-[#232327]"
              >
                <span className="text-[#9A9AA0]">⇤</span>
                <span className="text-[14.5px] text-[#ECECEE]">退出登录</span>
              </button>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-[11px] px-[18px] py-3.5"
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#232326] text-[12px] text-[#A8A8AD]">
              {initials}
            </span>
            <span className="text-[14.5px] text-[#C9C9CE]">{userName}</span>
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col bg-[#0D0D0E]">
        <div className="flex items-center justify-between border-b border-[#141416] px-[22px] py-[17px]">
          <button
            type="button"
            onClick={() => setPanel("settings")}
            className="flex min-w-0 items-center gap-3"
          >
            {active ? <BotAvatar color={active.color} size={26} /> : null}
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-medium text-[#ECECEE]">
                {active?.name ?? "选择助手"}
              </span>
            </span>
          </button>
          <button
            type="button"
            title="助手电脑"
            onClick={() => setPanel((p) => (p === "computer" ? null : "computer"))}
            className="grid h-[30px] w-[34px] place-items-center rounded-[9px] hover:bg-[#1B1B1E]"
            style={{ background: panel ? "#1B1B1E" : "transparent" }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#A8A8AD"
              strokeWidth="1.6"
            >
              <rect x="2" y="4" width="20" height="13" rx="2" />
              <path d="M8 21h8M12 17v4" />
            </svg>
          </button>
        </div>
        <div
          ref={messageScroll}
          className="rk-scroll flex flex-1 flex-col gap-[13px] overflow-y-auto px-7 py-6"
        >
          {snapshot?.olderCursor != null ? (
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => void loadOlderMessages()}
              className="self-center rounded-lg px-3 py-1.5 text-[13px] text-[#85858A] hover:bg-[#1A1A1D] hover:text-[#C9C9CE] disabled:opacity-50"
            >
              {loadingOlder ? "加载中…" : "加载更早的消息"}
            </button>
          ) : null}
          {(snapshot?.messages ?? []).map((message) => (
            <MessageView
              key={message.id}
              message={message}
              canAnswer={message.id === answerableAskMessageId}
              onOpenBot={(id) => navigate(`/app/${id}`)}
              onAnswer={async (text) => {
                if (!active) return;
                await rpc.threads.answer({
                  botId: active.id,
                  runId: message.runId ?? "",
                  messageId: message.id,
                  answer: text,
                });
                await refreshThread(active.id);
              }}
            />
          ))}
          {snapshot?.run && ["running", "queued", "leased"].includes(snapshot.run.status) ? (
            <div className="flex justify-start">
              <div
                className="rounded-[20px] bg-[#1A1A1D] px-[18px] py-[13px] text-[14.5px] text-[#85858A]"
                style={{ animation: "rkPulse 1.2s ease-in-out infinite" }}
              >
                正在工作…
              </div>
            </div>
          ) : null}
        </div>
        <div className="relative px-6 pb-6 pt-3">
          <input
            ref={fileInput}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              if (event.target.files) void uploadFiles(event.target.files);
            }}
          />
          {uploadError ? (
            <p className="mb-2 px-1 text-[12.5px] text-[#E65707]">{uploadError}</p>
          ) : null}
          {composerMenuOpen ? (
            <div className="absolute bottom-[72px] left-6 z-20 w-[240px] rounded-2xl border border-[#2A2A2F] bg-[#1A1A1D] p-1.5 shadow-[0_22px_50px_rgba(0,0,0,.55)]">
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 text-left hover:bg-[#232327]"
                onClick={() => {
                  setComposerMenuOpen(false);
                  setPluginsOpen(true);
                }}
              >
                <span className="text-[#9A9AA0]">⌘</span>
                <span className="text-[14.5px] text-[#ECECEE]">插件</span>
              </button>
              <button
                type="button"
                disabled={!active}
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 text-left hover:bg-[#232327] disabled:opacity-40"
                onClick={() => {
                  setComposerMenuOpen(false);
                  setPanel("computer");
                  void openComputer();
                }}
              >
                <span className="text-[#9A9AA0]">▣</span>
                <span className="text-[14.5px] text-[#ECECEE]">打开电脑</span>
              </button>
              <button
                type="button"
                disabled={!active}
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 text-left hover:bg-[#232327] disabled:opacity-40"
                onClick={() => {
                  setComposerMenuOpen(false);
                  setPanel("routine");
                }}
              >
                <span className="text-[#9A9AA0]">◷</span>
                <span className="text-[14.5px] text-[#ECECEE]">新建例行任务</span>
              </button>
              <button
                type="button"
                disabled={!active || uploading}
                className="flex w-full items-center gap-3 rounded-[11px] px-3 py-2.5 text-left hover:bg-[#232327] disabled:opacity-40"
                onClick={() => {
                  setComposerMenuOpen(false);
                  fileInput.current?.click();
                }}
              >
                <span className="text-[#9A9AA0]">↥</span>
                <span className="text-[14.5px] text-[#ECECEE]">
                  {uploading ? "正在上传…" : "上传附件到电脑"}
                </span>
              </button>
            </div>
          ) : null}
          <div className="flex items-center gap-3.5 rounded-full border border-[#202023] bg-[#131315] py-[9px] pr-2.5 pl-3">
            <button
              type="button"
              aria-label="更多操作"
              aria-expanded={composerMenuOpen}
              onClick={() => setComposerMenuOpen((open) => !open)}
              className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full border border-[#26262A] text-[18px] text-[#9A9AA0] hover:border-[#3A3A40] hover:text-[#ECECEE]"
            >
              +
            </button>
            {slashQuery && slashMatches.length > 0 ? (
              <div className="absolute bottom-[72px] left-[70px] z-20 w-[320px] overflow-hidden rounded-2xl border border-[#2A2A2F] bg-[#1A1A1D] py-1.5 shadow-[0_22px_50px_rgba(0,0,0,.55)]">
                {slashMatches.slice(0, 8).map((skill, index) => (
                  <button
                    key={skill.name}
                    type="button"
                    className={`flex w-full flex-col items-start px-3 py-2 text-left ${
                      index === slashIndex ? "bg-[#232327]" : ""
                    }`}
                    onMouseEnter={() => setSlashIndex(index)}
                    onClick={() => setDraft(`/${skill.name} `)}
                  >
                    <span className="text-[14px] text-[#ECECEE]">/{skill.name}</span>
                    {skill.description ? (
                      <span className="truncate text-[12px] text-[#6C6C70]">{skill.description}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (slashQuery && slashMatches.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSlashIndex((i) => (i + 1) % slashMatches.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                    return;
                  }
                  if (e.key === "Tab" || (e.key === "Enter" && !slashQuery.rest && !e.shiftKey)) {
                    e.preventDefault();
                    const picked = slashMatches[slashIndex] ?? slashMatches[0];
                    if (picked) setDraft(`/${picked.name} `);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setDraft(draft.replace(/^\S*/, "").trimStart());
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={active ? `发消息给 ${active.name}，或输入 / 调用 skill` : "发消息…"}
              className="flex-1 bg-transparent text-[15.5px] text-[#E9E9EA] outline-none"
            />
            {snapshot?.run && isActive(snapshot.run.status) ? (
              <button
                type="button"
                aria-label="停止"
                onClick={() =>
                  active &&
                  void rpc.threads.stop({ botId: active.id }).then(() => refreshThread(active.id))
                }
                className="grid h-9 w-9 place-items-center rounded-full bg-[#F1F1EF] text-[#17171A]"
              >
                ■
              </button>
            ) : (
              <button
                type="button"
                aria-label="发送"
                onClick={() => void send()}
                className="grid h-9 w-9 place-items-center rounded-full bg-[#F1F1EF] text-[#17171A]"
              >
                ↑
              </button>
            )}
          </div>
        </div>
      </main>

      <aside
        className={`flex h-full min-h-0 shrink-0 flex-col overflow-hidden bg-[#0A0A0B] transition-[width] duration-200 ease-out ${
          panel && active ? "w-[384px] border-l border-[#141416]" : "w-0"
        }`}
      >
        {panel && active ? (
          <div className="rk-scroll h-full w-[384px] overflow-y-auto px-5 py-[17px]">
            {panel !== "routine" && panel !== "create" ? (
              <div className="mb-4 flex items-center justify-between">
                <span className="text-[13.5px] text-[#85858A]">
                  {statusLabel(computer?.state ?? active.status)}
                </span>
                <div className="flex gap-3.5">
                  <button type="button" onClick={() => setPanel("settings")}>
                    ⚙
                  </button>
                  <button type="button" onClick={() => setPanel(null)}>
                    ✕
                  </button>
                </div>
              </div>
            ) : null}
            {panel === "computer" ? (
              <div>
                <div className="relative aspect-[16/10] overflow-hidden rounded-[14px] bg-[#0E0E10]">
                  {computerOpen ? (
                    <div className="grid h-full place-items-center text-sm text-[#6C6C70]">
                      已在完整窗口中打开
                    </div>
                  ) : computer?.kind === "desktop" ? (
                    <div className="grid h-full place-items-center px-6 text-center text-sm text-[#6C6C70]">
                      此助手运行在这台电脑上，而不是 Linux 桌面。Shell 和文件使用你的主目录。
                    </div>
                  ) : computer?.state === "running" && embeddedScreenUrl ? (
                    <iframe
                      title="助手屏幕预览"
                      src={embeddedScreenUrl}
                      sandbox={screenIframeSandbox(embeddedScreenUrl)}
                      className="h-full w-full border-0 bg-black"
                      allow="clipboard-read; clipboard-write"
                      style={{ pointerEvents: "none" }}
                    />
                  ) : (
                    <div className="grid h-full place-items-center text-sm text-[#6C6C70]">
                      {computerPlaceholder(
                        computer?.state,
                        booting,
                        computerLabel(computer?.mode, active.name),
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    className="absolute inset-0 cursor-pointer"
                    aria-label="打开电脑"
                    onClick={() => void openComputer()}
                  />
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-[13.5px] text-[#85858A]">
                    {computer?.busyBotName
                      ? `${computer.busyBotName} 正在使用`
                      : computer?.controlHolder === "user"
                        ? "你已接管"
                        : computer?.state === "suspended"
                          ? "已休眠"
                          : computerLabel(computer?.mode, active.name)}
                  </span>
                  {computer?.controlHolder === "user" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void releaseComputer()}
                    >
                      结束接管
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void openComputer()}
                    >
                      接管
                    </Button>
                  )}
                </div>
                <div className="mt-[30px] mb-3 text-[14px] text-[#85858A]">例行任务</div>
                {routines.map((routine) => (
                  <button
                    key={routine.id}
                    type="button"
                    onClick={() => {
                      setRoutineDraft({
                        name: routine.name,
                        prompt: routine.prompt,
                        schedule: presetFromCron(routine.cron),
                      });
                      setPanel("routine");
                    }}
                    className="flex w-full items-center gap-3 rounded-[11px] px-2.5 py-2.5 hover:bg-[#121214]"
                  >
                    <span className="text-[#E65707]">◷</span>
                    <span className="flex-1 text-left text-[14.5px] text-[#ECECEE]">
                      {routine.name}
                    </span>
                    <span className="text-[13px] text-[#6C6C70]">{formatCron(routine.cron)}</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={async () => {
                    const first = routines[0];
                    if (first) {
                      await rpc.routines.testRun({ routineId: first.id });
                      await refreshThread(active.id);
                    } else {
                      setRoutineDraft({ name: "", prompt: "", schedule: defaultCronPreset() });
                      setPanel("routine");
                    }
                  }}
                  className="mt-1 flex items-center gap-2.5 px-2.5 py-2.5 text-[14.5px] text-[#7A7A80]"
                >
                  立即运行
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRoutineDraft({ name: "", prompt: "", schedule: defaultCronPreset() });
                    setPanel("routine");
                  }}
                  className="mt-1 flex items-center gap-2.5 px-2.5 py-2.5 text-[14.5px] text-[#7A7A80]"
                >
                  + 新建例行任务
                </button>
              </div>
            ) : null}
            {panel === "create" ? (
              <CreateBotForm
                onCancel={() => setPanel(null)}
                onCreate={(input) => void createBot(input)}
              />
            ) : null}
            {panel === "settings" ? (
              <BotSettings
                key={active.id}
                bot={active}
                onOpenModels={() => openSettings("models")}
                onSave={async ({ computerMode, ...patch }) => {
                  if (computerMode !== active.computerMode) {
                    await rpc.bots.setComputer({
                      botId: active.id,
                      mode: computerMode,
                    });
                  }
                  await rpc.bots.update({ botId: active.id, ...patch });
                  await refreshBots();
                }}
                onExport={async () => {
                  const manifest = await rpc.export.bot({ botId: active.id });
                  const blob = new Blob([JSON.stringify(manifest, null, 2)], {
                    type: "application/json",
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${active.name.toLowerCase().replace(/\s+/g, "-")}-export.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                onArchive={async () => {
                  await rpc.bots.archive({ botId: active.id });
                  setPanel(null);
                  await refreshBots(true);
                }}
                onDelete={() => setDeleteTarget(active)}
              />
            ) : null}
            {panel === "routine" ? (
              <div>
                <div className="mb-5 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setPanel("computer")}
                    className="text-[#9A9AA0]"
                  >
                    ‹
                  </button>
                  <div className="text-[15.5px] font-medium text-[#F1F1F2]">例行任务</div>
                  <button type="button" onClick={() => setPanel(null)} className="text-[#6C6C70]">
                    ✕
                  </button>
                </div>
                <label className="text-[14px] text-[#85858A]">
                  名称
                  <input
                    value={routineDraft.name}
                    onChange={(e) => setRoutineDraft((s) => ({ ...s, name: e.target.value }))}
                    className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
                  />
                </label>
                <label className="mt-5 block text-[14px] text-[#85858A]">
                  指令
                  <textarea
                    value={routineDraft.prompt}
                    onChange={(e) => setRoutineDraft((s) => ({ ...s, prompt: e.target.value }))}
                    rows={4}
                    className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
                  />
                </label>
                <div className="mt-5 text-[14px] text-[#85858A]">
                  运行时间
                  <RoutineSchedule
                    value={routineDraft.schedule}
                    onChange={(schedule) => setRoutineDraft((s) => ({ ...s, schedule }))}
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await rpc.routines.create({
                      botId: active.id,
                      name: routineDraft.name || "例行任务",
                      prompt: routineDraft.prompt || "例行检查。",
                      cron: cronFromPreset(routineDraft.schedule),
                      timezone: "UTC",
                      active: true,
                      notify: true,
                    });
                    await refreshThread(active.id);
                    setPanel("computer");
                  }}
                  className="mt-5 rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[#17171A]"
                >
                  保存
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </aside>

      {contextBot && botMenu ? (
        <BotContextMenu
          bot={contextBot}
          position={botMenu.position}
          onClose={closeBotMenu}
          onTogglePinned={() => {
            setBotMenu(null);
            void rpc.bots
              .update({ botId: contextBot.id, pinned: !contextBot.pinned })
              .then(() => refreshBots());
          }}
          onToggleUnread={() => {
            const unread = !contextBot.unread;
            setBotMenu(null);
            const request = unread ? markBotUnread(contextBot.id) : markBotRead(contextBot.id);
            void request.catch(() => undefined);
          }}
          onEdit={() => {
            navigate(`/app/${contextBot.id}`);
            setPanel("settings");
            setBotMenu(null);
          }}
          onDuplicate={() => {
            setBotMenu(null);
            void rpc.bots.duplicate({ botId: contextBot.id }).then(async (bot) => {
              await refreshBots();
              navigate(`/app/${bot.id}`);
            });
          }}
          onArchive={() => {
            setBotMenu(null);
            void rpc.bots.archive({ botId: contextBot.id }).then(() => refreshBots(true));
          }}
          onDelete={() => {
            setDeleteTarget(contextBot);
            setBotMenu(null);
          }}
        />
      ) : null}

      {deleteTarget ? (
        <DeleteBotDialog
          bot={deleteTarget}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={async (deleteMemories) => {
            await rpc.bots.remove({ botId: deleteTarget.id, deleteMemories });
            setDeleteTarget(null);
            setPanel(null);
            await refreshBots(true);
          }}
        />
      ) : null}

      {pluginsOpen ? <PluginsOverlay onClose={() => setPluginsOpen(false)} /> : null}
      {settingsSection ? (
        <SettingsOverlay
          isOwner={isOwner}
          section={settingsSection}
          onSectionChange={(next) => openSettings(next)}
          onClose={closeSettings}
          onOpenPlugins={() => {
            closeSettings();
            setPluginsOpen(true);
          }}
          onSignOut={() => void authClient.signOut().then(() => navigate("/"))}
        />
      ) : null}

      {booting ? (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-[22px] bg-[rgba(4,4,5,.96)]">
          <div className="text-[19px] font-medium text-[#F1F1F2]">
            正在启动 {active?.name} 的电脑
          </div>
          <div className="h-[5px] w-[min(420px,70%)] overflow-hidden rounded-full bg-[#232327]">
            <div className="h-full w-2/3 rounded-full bg-[#F1F1EF]" />
          </div>
        </div>
      ) : computerOpen && active ? (
        <div className="absolute inset-0 z-30 flex flex-col bg-[#050506]">
          <div className="flex items-center justify-between gap-4 border-b border-[#171719] px-[18px] py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <BotAvatar color={active.color} size={28} />
              <span className="truncate text-[15.5px] font-medium text-[#ECECEE]">
                {computerLabel(computer?.mode, active.name)}
              </span>
              {computer?.controlHolder === "user" ? (
                <span className="rounded-full bg-[rgba(48,162,75,.14)] px-[11px] py-1 text-[13px] text-[#4ECB71]">
                  你已接管
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              {computer?.controlHolder === "user" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void releaseComputer()}
                >
                  结束接管
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void bootComputer({ takeControl: true, overlay: false })}
                >
                  接管
                </Button>
              )}
              <button
                type="button"
                className="text-[16px] text-[#85858A] hover:text-[#ECECEE]"
                aria-label="关闭电脑"
                onClick={() => setComputerOpen(false)}
              >
                ✕
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 bg-[#0E0E10]">
            {computer?.kind === "desktop" ? (
              <div className="grid h-full place-items-center px-8 text-center text-sm text-[#6C6C70]">
                此助手运行在这台电脑上，没有独立的 Linux 桌面。你可以让它使用
                shell；允许使用你主目录下的工作目录。
              </div>
            ) : computer?.state === "running" && embeddedScreenUrl ? (
              <iframe
                title="助手屏幕"
                src={embeddedScreenUrl}
                sandbox={screenIframeSandbox(embeddedScreenUrl)}
                className="h-full w-full border-0 bg-black"
                allow="clipboard-read; clipboard-write; fullscreen"
                style={{ pointerEvents: computer?.controlHolder === "user" ? "auto" : "none" }}
              />
            ) : (
              <div className="grid h-full place-items-center text-sm text-[#6C6C70]">
                {computer?.state === "suspended"
                  ? "电脑已休眠"
                  : computerLabel(computer?.mode, active.name)}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function applyThreadEvent(
  event: ProductEvent,
  setSnapshot: Dispatch<SetStateAction<ThreadSnapshot | null>>,
  setComputer: Dispatch<SetStateAction<ComputerStatus | null>>,
) {
            if (
              event.type === "thread.progress" ||
              event.type === "thread.subagent" ||
              event.type === "assignment.updated" ||
              event.type === "run.todo" ||
              event.type === "thread.message.created" ||
              event.type === "thread.message.updated" ||
              event.type === "run.waiting_input"
            ) {
    setSnapshot((prev) => reduceThreadSnapshot(prev, event));
  }
  if (isComputerStatusEvent(event)) {
    setComputer((prev) => reduceComputerStatus(prev, event));
  }
}

function latestAnswerableAskMessageId(snapshot: ThreadSnapshot | null): string | null {
  if (snapshot?.run?.status !== "waiting_input") return null;
  for (let index = snapshot.messages.length - 1; index >= 0; index -= 1) {
    const message = snapshot.messages[index];
    if (message?.runId !== snapshot.run.id) continue;
    if (message.blocks.some((block) => block.kind === "ask" && block.status !== "answered")) {
      return message.id;
    }
  }
  return null;
}

function MessageView({
  canAnswer,
  message,
  onAnswer,
  onOpenBot,
}: {
  canAnswer: boolean;
  message: ThreadMessage;
  onAnswer: (text: string) => Promise<void>;
  onOpenBot: (botId: string) => void;
}) {
  return (
    <>
      {message.blocks.map((block, i) => {
        if (block.kind === "meta") {
          return (
            <div
              key={i}
              className="flex items-center justify-center gap-2 py-1 text-[13.5px] text-[#85858A]"
            >
              <span className="text-[#E65707]">◷</span>
              <span>{block.text}</span>
            </div>
          );
        }
        if (block.kind === "progress") {
          return (
            <div key={i} className="flex justify-start">
              <div className="max-w-[74%] rounded-[20px] bg-[#1A1A1D] px-[18px] py-3 text-[15.5px] leading-[1.5] text-[#DFDFE2]">
                <ChatMarkdown streaming>{block.text}</ChatMarkdown>
              </div>
            </div>
          );
        }
        if (block.kind === "subagent") {
          const running = block.status === "running";
          const failed = block.status === "failed";
          return (
            <div
              key={i}
              className="w-[min(420px,90%)] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-medium text-[#ECECEE]">{block.name}</span>
                <span
                  className="rounded-full px-[11px] py-1 text-[13px]"
                  style={{
                    background: failed
                      ? "rgba(230,87,7,.14)"
                      : running
                        ? "rgba(245,160,60,.14)"
                        : "rgba(48,162,75,.14)",
                    color: failed ? "#E65707" : running ? "#F5A03C" : "#4ECB71",
                    animation: running ? "rkPulse 1.2s ease-in-out infinite" : undefined,
                  }}
                >
                  {running ? "子代理" : failed ? "失败" : "已完成"}
                </span>
              </div>
              <div className="mt-2 text-[13.5px] text-[#85858A]">{block.task}</div>
              {block.progress || block.result ? (
                <div className="mt-2.5 text-[14.5px] leading-[1.5] text-[#A8A8AD]">
                  <ChatMarkdown streaming={running}>
                    {block.result || block.progress || ""}
                  </ChatMarkdown>
                </div>
              ) : null}
            </div>
          );
        }
        if (block.kind === "todo") {
          return (
            <div
              key={i}
              className="w-[min(420px,90%)] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-medium text-[#ECECEE]">待办</span>
                <span className="text-[13px] text-[#85858A]">
                  {block.items.filter((item) => item.status === "done").length}/{block.items.length}
                </span>
              </div>
              <ul className="mt-2 space-y-1.5 text-[14.5px] text-[#DFDFE2]">
                {block.items.map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-3">
                    <span>{item.title}</span>
                    <span
                      className="shrink-0 rounded-full px-[11px] py-0.5 text-[13px]"
                      style={{
                        background:
                          item.status === "done"
                            ? "rgba(48,162,75,.14)"
                            : item.status === "blocked"
                              ? "rgba(245,160,60,.14)"
                              : "rgba(106,107,245,.14)",
                        color:
                          item.status === "done"
                            ? "#4ECB71"
                            : item.status === "blocked"
                              ? "#F5A03C"
                              : "#8B8CF8",
                      }}
                    >
                      {item.status === "done"
                        ? "已完成"
                        : item.status === "blocked"
                          ? "已阻塞"
                          : "待办"}
                    </span>
                  </li>
                ))}
              </ul>
              {block.note ? (
                <div className="mt-2.5 text-[13.5px] leading-[1.5] text-[#A8A8AD]">{block.note}</div>
              ) : null}
            </div>
          );
        }
        if (block.kind === "assignment") {
          const running = block.status === "running" || block.status === "queued";
          const failed = block.status === "failed";
          const blocked = block.status === "blocked" || block.status === "awaiting_user";
          return (
            <button
              key={i}
              type="button"
              onClick={() => onOpenBot(block.toBotId)}
              className="w-[min(420px,90%)] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4 text-left"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-medium text-[#ECECEE]">{block.title}</span>
                <span
                  className="rounded-full px-[11px] py-1 text-[13px]"
                  style={{
                    background: failed
                      ? "rgba(230,87,7,.14)"
                      : blocked
                        ? "rgba(245,160,60,.14)"
                        : running
                          ? "rgba(106,107,245,.14)"
                          : "rgba(48,162,75,.14)",
                    color: failed ? "#E65707" : blocked ? "#F5A03C" : running ? "#8B8CF8" : "#4ECB71",
                  }}
                >
                  {block.status === "awaiting_user"
                    ? "待确认"
                    : block.status === "done"
                      ? "已交卷"
                      : block.status}
                </span>
              </div>
              <div className="mt-2 text-[13.5px] text-[#85858A]">{block.toName}</div>
              {block.progress || block.resultSummary ? (
                <div className="mt-2.5 text-[14.5px] leading-[1.5] text-[#A8A8AD]">
                  {block.resultSummary || block.progress}
                </div>
              ) : null}
            </button>
          );
        }
        if (block.kind === "child_bot") {
          const removed = block.status === "deleted" || block.status === "archived";
          return (
            <button
              key={i}
              type="button"
              disabled={removed}
              onClick={() => onOpenBot(block.botId)}
              className="w-[min(340px,90%)] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4 text-left disabled:opacity-60"
            >
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-medium text-[#ECECEE]">{block.name}</span>
                <span
                  className="rounded-full px-[11px] py-1 text-[13px]"
                  style={{
                    background: removed ? "rgba(230,87,7,.14)" : "rgba(48,162,75,.14)",
                    color: removed ? "#E65707" : "#4ECB71",
                  }}
                >
                  {block.status === "archived"
                    ? "已归档"
                    : block.status === "deleted"
                      ? "已删除"
                      : "助手"}
                </span>
              </div>
              <div className="mt-2 text-[14.5px] leading-[1.5] text-[#A8A8AD]">
                {removed
                  ? block.status === "archived"
                    ? "已归档此助手。它的对话、记忆和文件都会保留。"
                    : "已删除此助手，包括它的对话、电脑和记忆。"
                  : block.title || "已打开自己的对话。点击切换。"}
              </div>
            </button>
          );
        }
        if (block.kind === "text" && message.role === "user") {
          return (
            <div key={i} className="flex justify-end">
              <div className="max-w-[70%] rounded-[20px] bg-[#F1F1EF] px-[18px] py-3 text-[15.5px] leading-[1.45] text-[#1A1A1A]">
                {block.text}
              </div>
            </div>
          );
        }
        if (block.kind === "text") {
          return (
            <div key={i} className="flex justify-start">
              <div className="max-w-[74%] rounded-[20px] bg-[#1A1A1D] px-[18px] py-3 text-[15.5px] leading-[1.5] text-[#DFDFE2]">
                <ChatMarkdown>{block.text}</ChatMarkdown>
              </div>
            </div>
          );
        }
        if (block.kind === "card") {
          return (
            <div key={i} className="flex justify-start">
              <div className="flex flex-col gap-2 rounded-[20px] bg-[#1A1A1D] px-5 py-4">
                {block.lines.map((line) => (
                  <div key={line.k} className="flex items-baseline gap-2.5 text-[15px]">
                    <span className="text-[#30A24B]">✓</span>
                    <span className="font-semibold text-white">{line.k}</span>
                    <span className="text-[#85858A]">→</span>
                    <span>{line.v}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        }
        if (block.kind === "ask") {
          return <AskCard key={i} block={block} canAnswer={canAnswer} onAnswer={onAnswer} />;
        }
        if (block.kind === "computer") {
          return (
            <div
              key={i}
              className="w-[340px] rounded-[18px] border border-[#232326] bg-[#17171A] px-[18px] py-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-medium text-[#ECECEE]">电脑</span>
                <span className="rounded-full bg-[rgba(48,162,75,.14)] px-[11px] py-1 text-[13px] text-[#4ECB71]">
                  {statusLabel(block.state)}
                </span>
              </div>
              <div className="my-2.5 text-[14.5px] leading-[1.5] text-[#A8A8AD]">
                <ChatMarkdown>{block.text}</ChatMarkdown>
              </div>
            </div>
          );
        }
        return null;
      })}
    </>
  );
}

type AskBlock = Extract<ThreadMessage["blocks"][number], { kind: "ask" }>;

function AskCard({
  block,
  canAnswer,
  onAnswer,
}: {
  block: AskBlock;
  canAnswer: boolean;
  onAnswer: (text: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [answer, setAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submitAnswer(value: string) {
    const text = value.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    try {
      await onAnswer(text);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-[74%] rounded-[20px] border border-[#242428] bg-[#141417] px-5 py-[17px]">
      <div className="text-[15.5px] leading-[1.5] text-[#ECECEE]">
        <ChatMarkdown>{block.text}</ChatMarkdown>
      </div>
      {block.detail ? (
        <pre className="mt-3 rounded-xl bg-[#0E0E10] px-3.5 py-3 font-mono text-[12.5px] leading-[1.7] text-[#85858A]">
          {block.detail}
        </pre>
      ) : null}
      {block.status === "answered" ? (
        <div className="mt-3.5 text-[13.5px] font-medium text-[#4ECB71]">
          {block.answer ? `已回答：${block.answer}` : "已回答"}
        </div>
      ) : !canAnswer ? (
        <div className="mt-3.5 text-[13.5px] font-medium text-[#85858A]">已失效</div>
      ) : editing ? (
        <form
          className="mt-3.5 flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submitAnswer(answer);
          }}
        >
          <input
            aria-label="回答"
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            placeholder="输入你的回答"
            className="rounded-[11px] border border-[#303035] bg-[#0E0E10] px-3.5 py-2.5 text-[14.5px] text-[#ECECEE] outline-none focus:border-[#66666D]"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!answer.trim() || submitting}
              className="rounded-[11px] bg-[#F1F1EF] px-[17px] py-2 text-[14.5px] font-medium text-[#17171A] disabled:opacity-50"
            >
              {submitting ? "发送中…" : "发送回答"}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setAnswer("");
                setEditing(false);
              }}
              className="rounded-[11px] border border-[#26262A] px-[17px] py-2 text-[14.5px] text-[#C9C9CE] disabled:opacity-50"
            >
              取消
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-3.5 flex gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitAnswer("approved")}
            className="rounded-[11px] bg-[#F1F1EF] px-[17px] py-2 text-[14.5px] font-medium text-[#17171A] disabled:opacity-50"
          >
            {submitting ? "发送中…" : "发送"}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => setEditing(true)}
            className="rounded-[11px] border border-[#26262A] px-[17px] py-2 text-[14.5px] text-[#C9C9CE] disabled:opacity-50"
          >
            先修改
          </button>
        </div>
      )}
    </div>
  );
}

function ComputerModePicker({
  value,
  onChange,
}: {
  value: ComputerMode;
  onChange: (value: ComputerMode) => void;
}) {
  return (
    <div className="mt-4">
      <div className="text-[14px] text-[#85858A]">电脑</div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {(["team", "dedicated"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={value === mode}
            onClick={() => onChange(mode)}
            className={`rounded-[11px] border px-3.5 py-3 text-[14px] capitalize ${
              value === mode
                ? "border-[#6C6C70] bg-[#1A1A1D] text-[#ECECEE]"
                : "border-[#26262A] text-[#85858A]"
            }`}
          >
            {mode === "team" ? "团队" : "专用"}
          </button>
        ))}
      </div>
    </div>
  );
}

function CreateBotForm({
  onCreate,
  onCancel,
}: {
  onCreate: (input: {
    name: string;
    title: string;
    description: string;
    computerMode: ComputerMode;
  }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [computerMode, setComputerMode] = useState<ComputerMode>("team");

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <span className="text-[13.5px] text-[#85858A]">新建助手</span>
        <button type="button" onClick={onCancel}>
          ✕
        </button>
      </div>
      <label className="mt-6 block text-[14px] text-[#85858A]">
        名称
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="给助手起个名字"
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        标题
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="描述这个助手是做什么的"
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        描述
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="这个助手的用途"
          rows={4}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <ComputerModePicker value={computerMode} onChange={setComputerMode} />
      <button
        type="button"
        disabled={!name.trim()}
        onClick={() => onCreate({ name, title, description, computerMode })}
        className="mt-5 rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[#17171A] disabled:opacity-40"
      >
        创建
      </button>
    </div>
  );
}

function CrewRoster({ botId }: { botId: string }) {
  const navigate = useNavigate();
  const [crew, setCrew] = useState<{
    name: string;
    members: Array<{ botId: string; name: string; role: string; title: string }>;
    assignments: Array<{ id: string; title: string; status: string; toName: string }>;
  } | null>(null);

  useEffect(() => {
    void rpc.crew
      .get({ botId })
      .then((row) =>
        setCrew(
          row
            ? {
                name: row.name,
                members: row.members,
                assignments: row.assignments.map((item) => ({
                  id: item.id,
                  title: item.title,
                  status: item.status,
                  toName: item.toName,
                })),
              }
            : null,
        ),
      )
      .catch(() => setCrew(null));
  }, [botId]);

  if (!crew) return null;
  return (
    <div className="mt-5 rounded-[14px] border border-[#232326] bg-[#17171A] p-3">
      <div className="text-[14px] font-medium text-[#ECECEE]">团队 · {crew.name}</div>
      <ul className="mt-2 flex flex-col gap-1.5">
        {crew.members.map((member) => (
          <li key={member.botId}>
            <button
              type="button"
              onClick={() => navigate(`/app/${member.botId}`)}
              className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left hover:bg-[#1C1C1F]"
            >
              <span className="text-[13.5px] text-[#ECECEE]">{member.name}</span>
              <span className="text-[12px] text-[#6C6C70]">
                {member.role === "lead" ? "领导" : member.title || "工人"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {crew.assignments.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-1 border-t border-[#202023] pt-2">
          {crew.assignments.map((row) => (
            <li key={row.id} className="flex items-center justify-between px-2 py-1 text-[12.5px]">
              <span className="truncate text-[#C9C9CE]">{row.title}</span>
              <span className="text-[#6C6C70]">{row.status}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function BotSettings({
  bot,
  onSave,
  onExport,
  onArchive,
  onDelete,
  onOpenModels,
}: {
  bot: Bot;
  onOpenModels: () => void;
  onSave: (patch: {
    name?: string;
    title?: string;
    description?: string;
    instructions?: string;
    computerMode: ComputerMode;
    modelProvider?: string | null;
    modelId?: string | null;
  }) => Promise<void>;
  onExport: () => Promise<void>;
  onArchive: () => Promise<void>;
  onDelete: () => void;
}) {
  const [name, setName] = useState(bot.name);
  const [title, setTitle] = useState(bot.title);
  const [description, setDescription] = useState(bot.description);
  const [computerMode, setComputerMode] = useState(bot.computerMode);
  const [modelRef, setModelRef] = useState(
    bot.modelProvider && bot.modelId ? `${bot.modelProvider}/${bot.modelId}` : "",
  );
  const [catalog, setCatalog] = useState<
    Array<{ provider: string; providerName?: string; id: string; label: string }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void rpc.models
      .list({ configuredOnly: true })
      .then(setCatalog)
      .catch(() => undefined);
  }, []);

  return (
    <div>
      <div className="flex justify-center">
        <BotAvatar color={bot.color} size={64} />
      </div>
      <label className="mt-6 block text-[14px] text-[#85858A]">
        名称
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        标题
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        描述
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={4}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        />
      </label>
      <label className="mt-4 block text-[14px] text-[#85858A]">
        模型
        <select
          value={modelRef}
          onChange={(e) => setModelRef(e.target.value)}
          className="mt-2 w-full rounded-[11px] border border-[#26262A] bg-transparent px-3.5 py-3 text-[#ECECEE]"
        >
          <option value="">使用部署默认模型</option>
          {catalog.map((entry) => {
            const value = `${entry.provider}/${entry.id}`;
            return (
              <option key={value} value={value}>
                {entry.providerName ?? entry.provider} / {entry.label}
              </option>
            );
          })}
        </select>
      </label>
      <button
        type="button"
        onClick={onOpenModels}
        className="mt-2 text-[12.5px] text-[#85858A] hover:text-[#C9C9CE]"
      >
        管理部署模型 →
      </button>
      <ComputerModePicker value={computerMode} onChange={setComputerMode} />
      <CrewRoster botId={bot.id} />
      <SkillsEditor scope="bot" botId={bot.id} />
      {error ? <p className="mt-2 text-[13px] text-[#E65707]">{error}</p> : null}
      <div className="mt-5 flex flex-col items-start gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setSaving(true);
            setError(null);
            const [modelProvider, modelId] = modelRef.includes("/")
              ? (modelRef.split("/") as [string, string])
              : [null, null];
            void onSave({
              name,
              title,
              description,
              instructions: description,
              computerMode,
              modelProvider,
              modelId,
            })
              .catch((err) => setError(err instanceof Error ? err.message : "保存失败"))
              .finally(() => setSaving(false));
          }}
          className="rounded-[11px] bg-[#F1F1EF] px-4 py-2 text-[#17171A] disabled:opacity-40"
        >
          保存
        </button>
        <button
          type="button"
          onClick={() => void onExport()}
          className="text-[14px] text-[#85858A]"
        >
          导出
        </button>
        <button
          type="button"
          disabled={archiving}
          onClick={() => {
            setArchiving(true);
            setError(null);
            void onArchive()
              .catch((err) => setError(err instanceof Error ? err.message : "归档失败"))
              .finally(() => setArchiving(false));
          }}
          className="text-[14px] text-[#85858A] disabled:opacity-40"
        >
          {archiving ? "归档中…" : "归档助手"}
        </button>
        <button type="button" onClick={onDelete} className="text-[14px] text-[#E65707]">
          删除助手…
        </button>
      </div>
    </div>
  );
}

function DeleteBotDialog({
  bot,
  onCancel,
  onConfirm,
}: {
  bot: Bot;
  onCancel: () => void;
  onConfirm: (deleteMemories: boolean) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState(false);
  const [deleteMemories, setDeleteMemories] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !deleting) onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleting, onCancel]);

  return (
    <div
      role="presentation"
      className="absolute inset-0 z-50 grid place-items-center bg-[rgba(4,4,5,.76)] px-5"
      onPointerDown={() => {
        if (!deleting) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-bot-title"
        aria-describedby="delete-bot-description"
        className="w-full max-w-[420px] rounded-[18px] border border-[#343438] bg-[#1A1A1D] p-5 shadow-[0_24px_70px_rgba(0,0,0,.65)]"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <h2 id="delete-bot-title" className="text-[17px] font-medium text-[#F1F1F2]">
          删除 {bot.name}？
        </h2>
        <p id="delete-bot-description" className="mt-2 text-[14px] leading-6 text-[#9A9AA0]">
          它的对话、文件和例行任务将被永久删除。它创建的助手会保留在你的列表中。
        </p>
        <fieldset className="mt-4 space-y-2">
          <legend className="mb-2 text-[13.5px] text-[#C9C9CE]">如何处理它的记忆？</legend>
          <label className="flex cursor-pointer gap-3 rounded-[11px] border border-[#343438] p-3">
            <input
              type="radio"
              name="delete-memory"
              checked={!deleteMemories}
              onChange={() => setDeleteMemories(false)}
            />
            <span>
              <span className="block text-[14px] text-[#ECECEE]">保留记忆</span>
              <span className="mt-0.5 block text-[12.5px] text-[#85858A]">
                转移到你的共享记忆中。
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer gap-3 rounded-[11px] border border-[#343438] p-3">
            <input
              type="radio"
              name="delete-memory"
              checked={deleteMemories}
              onChange={() => setDeleteMemories(true)}
            />
            <span>
              <span className="block text-[14px] text-[#ECECEE]">一并删除记忆</span>
              <span className="mt-0.5 block text-[12.5px] text-[#85858A]">
                此操作无法撤销。
              </span>
            </span>
          </label>
        </fieldset>
        {error ? <p className="mt-3 text-[13.5px] text-[#FF5364]">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2.5">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="rounded-[10px] px-3.5 py-2 text-[14px] text-[#C9C9CE] hover:bg-[#29292D] disabled:opacity-40"
          >
            取消
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => {
              setDeleting(true);
              setError(null);
              void onConfirm(deleteMemories).catch((err: unknown) => {
                setError(err instanceof Error ? err.message : "删除助手失败");
                setDeleting(false);
              });
            }}
            className="rounded-[10px] bg-[#FF5364] px-3.5 py-2 text-[14px] font-medium text-white disabled:opacity-40"
          >
            {deleting ? "删除中…" : "删除"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 轮询屏幕代理直到就绪（电脑容器冷启动时 noVNC 需要数秒到数十秒）。 */
async function waitForScreenReady(url: string, stillWanted: () => boolean): Promise<boolean> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!stillWanted()) return false;
    try {
      const probe = await fetch(url, { cache: "no-store" });
      if (probe.ok) return true;
    } catch {
      // 代理暂不可达，继续等待
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return false;
}

function embeddableScreenUrl(url: string | null): string | null {  if (!url) return null;
  try {
    const parsed = new URL(url, window.location.href);
    const page = new URL(window.location.href);
    const local = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    const pagePort = page.port || (page.protocol === "https:" ? "443" : "80");
    if (local && parsed.port && parsed.port !== pagePort) {
      return null;
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function screenIframeSandbox(url: string | null) {
  if (!url) return undefined;
  try {
    return new URL(url, window.location.href).pathname.startsWith("/novnc/")
      ? "allow-scripts allow-pointer-lock"
      : undefined;
  } catch {
    return undefined;
  }
}

function computerPlaceholder(
  state: ComputerStatus["state"] | undefined,
  booting: boolean,
  label: string,
) {
  if (state === "booting" || booting) return "正在启动实时桌面…";
  if (state === "running") return label;
  if (state === "suspended") return "电脑已休眠 — 接管即可唤醒";
  if (state === "error") return "电脑启动失败";
  return "电脑已停止";
}

function computerLabel(mode: ComputerStatus["mode"] | undefined, botName: string) {
  return mode === "dedicated" ? `${botName} 的电脑` : "团队电脑";
}

function parseSlashQuery(draft: string): { name: string; rest: string } | null {
  if (!draft.startsWith("/")) return null;
  const match = draft.match(/^\/([a-z0-9-]*)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  return { name: match[1] ?? "", rest: match[2] ?? "" };
}

function expandSlashSkill(
  draft: string,
  skills: Array<{ name: string; description: string; content: string }>,
): string | null {
  const parsed = parseSlashQuery(draft.trim());
  if (!parsed?.name) return null;
  const skill = skills.find((entry) => entry.name === parsed.name);
  if (!skill || !skill.content.trim()) return null;
  const block = `<skill name="${skill.name}" location="skills/${skill.name}/SKILL.md">\n${skill.content}\n</skill>`;
  return parsed.rest.trim() ? `${block}\n\n${parsed.rest.trim()}` : block;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function statusLabel(status: string) {
  switch (status) {
    case "idle":
      return "空闲";
    case "running":
      return "运行中";
    case "streaming":
      return "进行中";
    case "booting":
      return "启动中";
    case "suspended":
      return "已休眠";
    case "error":
      return "错误";
    case "stopped":
      return "已停止";
    default:
      return status;
  }
}
