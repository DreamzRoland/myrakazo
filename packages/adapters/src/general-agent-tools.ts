import type {
  AdapterContext,
  ComputerRef,
  MemoryStore,
  SandboxProvider,
} from "@rakazo/adapter-kit";
import type { ComputerMode, MessageBlock } from "@rakazo/contracts";
import { createThreadMessage, type PrismaClient, type ThreadEvents } from "@rakazo/db";
import {
  type AgentState,
  MAX_FETCH_BYTES,
  MAX_SEARCH_RESULTS,
  mergeTodos,
  persistAgentState,
} from "./agent-state.js";
import {
  assertSkillName,
  type BotSkill,
  renderSkillMarkdown,
  writeBotSkill,
} from "./bot-skills.js";
import {
  displayBotWorkspacePath,
  normalizeWorkspacePath,
  resolveBotWorkspaceCwd,
  resolveBotWorkspacePath,
} from "./computer-support.js";
import type { SearchProvider } from "./search-provider.js";
import {
  appendToolsMarkdown,
  applyUniqueEdit,
  grepText,
  matchGlob,
  MAX_GLOB_HITS,
  MAX_GREP_HITS,
  scriptInterpreter,
  type GrepHit,
} from "./workspace-tools.js";

const SCRIPT_MAX_BYTES = 250_000;
const MAX_WALK_FILES = 400;

export type GeneralAgentToolContext = {
  prisma: PrismaClient;
  events: ThreadEvents;
  sandbox: SandboxProvider;
  memory: MemoryStore;
  search: SearchProvider;
  fetchUrl: (url: string) => Promise<unknown>;
  computer: ComputerRef;
  computerMode: ComputerMode;
  botId: string;
  botName: string;
  workspaceId: string;
  userId: string;
  threadId: string;
  runId: string;
  dataDir: string;
  context: AdapterContext;
  agentState: AgentState;
  loadedSkills: BotSkill[];
  allowBotSelfSkills: boolean;
  allowInstructionPatch: boolean;
  runSandboxCommand: (
    argv: string[],
    cwd: string | undefined,
  ) => Promise<{ stdout: string; stderr: string; code: number }>;
};

export async function applyGeneralAgentTool(
  ctx: GeneralAgentToolContext,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown | undefined> {
  switch (name) {
    case "web_search":
      return webSearch(ctx, args);
    case "fetch_url":
      return fetchUrlTool(ctx, args);
    case "todo_write":
      return todoWrite(ctx, args);
    case "glob_files":
      return globFiles(ctx, args);
    case "grep_files":
      return grepFiles(ctx, args);
    case "edit_file":
      return editFile(ctx, args);
    case "run_script":
      return runScript(ctx, args);
    case "reflect":
      return reflect(ctx, args);
    case "register_script":
      return registerScript(ctx, args);
    case "update_instructions":
      return updateInstructions(ctx, args);
    default:
      return undefined;
  }
}

async function webSearch(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  ctx.agentState.usedSearch = true;
  const query = String(args.query ?? "").trim();
  if (!query) return { error: "query is required" };
  const count = Number(args.count ?? MAX_SEARCH_RESULTS);
  try {
    return await ctx.search.search(query, count);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "search failed" };
  }
}

async function fetchUrlTool(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  ctx.agentState.usedSearch = true;
  const url = String(args.url ?? "").trim();
  if (!url) return { error: "url is required" };
  try {
    const result = await ctx.fetchUrl(url);
    if (result && typeof result === "object" && "text" in result) {
      const text = String((result as { text: unknown }).text ?? "");
      if (text.length > MAX_FETCH_BYTES) {
        return { ...result, text: text.slice(0, MAX_FETCH_BYTES), truncated: true };
      }
    }
    return result;
  } catch (error) {
    return { error: error instanceof Error ? error.message : "fetch failed", url };
  }
}

async function todoWrite(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  ctx.agentState.todos = mergeTodos(ctx.agentState.todos, args.items);
  if (typeof args.note === "string") ctx.agentState.todoNote = args.note;
  const block: MessageBlock = {
    kind: "todo",
    runId: ctx.runId,
    items: ctx.agentState.todos,
    note: ctx.agentState.todoNote,
  };
  await ctx.events.append({
    workspaceId: ctx.workspaceId,
    threadId: ctx.threadId,
    botId: ctx.botId,
    runId: ctx.runId,
    type: "run.todo",
    payload: { ...block },
  });
  if (ctx.agentState.todoMessageId) {
    await ctx.prisma.message.update({
      where: { id: ctx.agentState.todoMessageId },
      data: { blocks: [block] },
    });
    await ctx.events.append({
      workspaceId: ctx.workspaceId,
      threadId: ctx.threadId,
      botId: ctx.botId,
      runId: ctx.runId,
      type: "thread.message.updated",
      payload: { messageId: ctx.agentState.todoMessageId, role: "bot", blocks: [block] },
    });
  } else {
    const message = await createThreadMessage(ctx.prisma, {
      threadId: ctx.threadId,
      role: "bot",
      blocks: [block],
      runId: ctx.runId,
    });
    ctx.agentState.todoMessageId = message.id;
    await ctx.events.append({
      workspaceId: ctx.workspaceId,
      threadId: ctx.threadId,
      botId: ctx.botId,
      runId: ctx.runId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks: [block] },
    });
  }
  await persistAgentState(ctx.prisma, ctx.runId, ctx.agentState);
  return { ok: true, todos: ctx.agentState.todos };
}

async function globFiles(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  const pattern = String(args.pattern ?? args.glob ?? "**/*");
  const rooted = workspacePath(ctx, String(args.path ?? ""));
  if ("error" in rooted) return rooted;
  const files = await walkFiles(ctx, String(args.path ?? ""));
  if ("error" in files) return files;
  const matches = files.files.filter((path) => matchGlob(pattern, path)).slice(0, MAX_GLOB_HITS);
  return { pattern, path: String(args.path ?? ""), files: matches };
}

async function grepFiles(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  const pattern = String(args.pattern ?? args.query ?? "");
  if (!pattern) return { error: "pattern is required" };
  const glob = String(args.glob ?? args.include ?? "**/*");
  const files = await walkFiles(ctx, String(args.path ?? ""));
  if ("error" in files) return files;
  const hits: GrepHit[] = [];
  for (const filePath of files.files) {
    if (!matchGlob(glob, filePath)) continue;
    const stored = workspacePath(ctx, filePath);
    if ("error" in stored) continue;
    let bytes: Uint8Array;
    try {
      bytes = await ctx.sandbox.readFile(ctx.computer, stored.path, ctx.context, {
        maxBytes: SCRIPT_MAX_BYTES + 1,
      });
    } catch {
      continue;
    }
    const result = grepText(filePath, bytes, pattern, hits, MAX_GREP_HITS);
    if (result.error) return result;
    if (hits.length >= MAX_GREP_HITS) break;
  }
  return { pattern, hits, truncated: hits.length >= MAX_GREP_HITS };
}

async function editFile(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  const filePath = String(args.path ?? "");
  const stored = workspacePath(ctx, filePath);
  if ("error" in stored) return stored;
  let bytes: Uint8Array;
  try {
    bytes = await ctx.sandbox.readFile(ctx.computer, stored.path, ctx.context, {
      maxBytes: SCRIPT_MAX_BYTES,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "file not found", path: filePath };
  }
  if (bytes.includes(0)) return { error: "file is not UTF-8 text", path: filePath };
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { error: "file is not UTF-8 text", path: filePath };
  }
  const edited = applyUniqueEdit(content, String(args.old_string ?? ""), String(args.new_string ?? ""));
  if ("error" in edited) return { ...edited, path: filePath };
  await ctx.sandbox.writeFile(
    ctx.computer,
    { path: stored.path, content: new TextEncoder().encode(edited.content) },
    ctx.context,
  );
  ctx.agentState.usedWrite = true;
  return { ok: true, path: filePath };
}

async function runScript(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  const filePath = String(args.path ?? "");
  const stored = workspacePath(ctx, filePath);
  if ("error" in stored) return stored;
  const interpreted = scriptInterpreter(stored.path);
  if ("error" in interpreted) return { ...interpreted, path: filePath };
  const extra = Array.isArray(args.args) ? args.args.map((item) => String(item)) : [];
  const cwd = resolveBotWorkspaceCwd(ctx.computerMode, ctx.botId, undefined);
  const result = await ctx.runSandboxCommand([...interpreted.argv, ...extra], cwd);
  return { ...result, path: filePath };
}

async function reflect(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  if (!ctx.allowBotSelfSkills) return { error: "self-improvement is disabled" };
  const summary = String(args.summary ?? "").trim();
  const lessons = String(args.lessons ?? summary).trim();
  if (!lessons) return { error: "summary or lessons is required" };
  await ctx.memory.commit(
    {
      scope: "bot",
      botId: ctx.botId,
      path: "LESSONS.md",
      content: lessons.endsWith("\n") ? lessons : `${lessons}\n`,
      sourceRunId: ctx.runId,
      sourceThreadId: ctx.threadId,
    },
    ctx.context,
  );
  ctx.agentState.reflected = true;
  ctx.agentState.lessonsDirty = true;
  let skill: unknown;
  if (args.skill && typeof args.skill === "object") {
    skill = await createSkillFromArgs(ctx, args.skill as Record<string, unknown>);
  }
  await persistAgentState(ctx.prisma, ctx.runId, ctx.agentState);
  return { ok: true, summary, skill };
}

async function registerScript(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  if (!ctx.allowBotSelfSkills) return { error: "self-improvement is disabled" };
  const filePath = String(args.path ?? "");
  const stored = workspacePath(ctx, filePath);
  if ("error" in stored) return stored;
  const interpreted = scriptInterpreter(stored.path);
  if ("error" in interpreted) return interpreted;
  try {
    await ctx.sandbox.readFile(ctx.computer, stored.path, ctx.context, { maxBytes: SCRIPT_MAX_BYTES });
  } catch {
    return { error: "script not found in the bot home", path: filePath };
  }
  const name = String(args.name ?? filePath.replace(/^.*\//, "")).trim();
  const description = String(args.description ?? name).trim();
  const catalogPath = workspacePath(ctx, "TOOLS.md");
  if ("error" in catalogPath) return catalogPath;
  let existing = "";
  try {
    const bytes = await ctx.sandbox.readFile(ctx.computer, catalogPath.path, ctx.context, {
      maxBytes: 20_000,
    });
    existing = new TextDecoder().decode(bytes);
  } catch {
    existing = "";
  }
  const next = appendToolsMarkdown(existing, { name, path: filePath, description });
  await ctx.sandbox.writeFile(
    ctx.computer,
    { path: catalogPath.path, content: new TextEncoder().encode(next) },
    ctx.context,
  );
  ctx.agentState.usedWrite = true;
  return { ok: true, name, path: filePath, catalog: "TOOLS.md" };
}

async function updateInstructions(ctx: GeneralAgentToolContext, args: Record<string, unknown>) {
  if (!ctx.allowInstructionPatch) return { error: "instruction patches are disabled" };
  const patch = String(args.patch ?? args.instructions ?? "").trim();
  if (!patch) return { error: "patch is required" };
  ctx.agentState.pendingInstructionPatch = patch;
  await persistAgentState(ctx.prisma, ctx.runId, ctx.agentState);
  return {
    ok: true,
    ask: true,
    question: `Apply this update to ${ctx.botName}'s instructions?\n\n${patch.slice(0, 1200)}`,
  };
}

export async function createSkillFromArgs(
  ctx: GeneralAgentToolContext,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (!ctx.allowBotSelfSkills) return { error: "self-improvement is disabled" };
  let skillName: string;
  try {
    skillName = assertSkillName(String(args.name ?? ""));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "invalid skill name" };
  }
  const description = String(args.description ?? skillName);
  const content = String(args.content ?? "");
  if (!content.trim()) return { error: "skill content is required" };
  const written = await writeBotSkill(ctx.dataDir, {
    name: skillName,
    description,
    content,
    scope: "bot",
    botId: ctx.botId,
  });
  await ctx.sandbox.writeFile(
    ctx.computer,
    {
      path: resolveBotWorkspacePath(ctx.computerMode, ctx.botId, written.sandboxPath),
      content: new TextEncoder().encode(
        renderSkillMarkdown({
          name: written.name,
          description: written.description,
          content: written.content,
        }),
      ),
    },
    ctx.context,
  );
  if (!ctx.loadedSkills.some((skill) => skill.name === written.name && skill.scope === "bot")) {
    ctx.loadedSkills.unshift(written);
  }
  return {
    ok: true,
    name: written.name,
    scope: "bot",
    path: written.sandboxPath,
    invoke: `/${written.name}`,
  };
}

function workspacePath(ctx: GeneralAgentToolContext, relative: string): { path: string } | { error: string } {
  try {
    if (relative.includes("\0")) return { error: "Path escapes the computer workspace" };
    const normalized = normalizeWorkspacePath(relative);
    return { path: resolveBotWorkspacePath(ctx.computerMode, ctx.botId, normalized) };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Path escapes the computer workspace",
    };
  }
}

async function walkFiles(
  ctx: GeneralAgentToolContext,
  relative: string,
): Promise<{ files: string[] } | { error: string }> {
  const rooted = workspacePath(ctx, relative);
  if ("error" in rooted) return rooted;
  const files: string[] = [];
  const queue = [relative];
  while (queue.length && files.length < MAX_WALK_FILES) {
    const current = queue.shift() ?? "";
    const stored = workspacePath(ctx, current);
    if ("error" in stored) continue;
    let entries: Awaited<ReturnType<SandboxProvider["listFiles"]>>;
    try {
      entries = await ctx.sandbox.listFiles(ctx.computer, stored.path, ctx.context);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const display = displayBotWorkspacePath(ctx.computerMode, ctx.botId, current, entry.path);
      if (entry.kind === "dir") queue.push(display);
      else files.push(display);
      if (files.length >= MAX_WALK_FILES) break;
    }
  }
  return { files };
}

export async function loadToolsCatalog(
  ctx: Pick<
    GeneralAgentToolContext,
    "sandbox" | "computer" | "computerMode" | "botId" | "context"
  >,
): Promise<string> {
  try {
    const path = resolveBotWorkspacePath(ctx.computerMode, ctx.botId, "TOOLS.md");
    const bytes = await ctx.sandbox.readFile(ctx.computer, path, ctx.context, { maxBytes: 20_000 });
    return new TextDecoder().decode(bytes).trim();
  } catch {
    return "";
  }
}
