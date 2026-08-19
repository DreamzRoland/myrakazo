import type { JobPublisher } from "@rakazo/adapter-kit";
import { runContinueJob } from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient } from "@rakazo/db";

export const MAX_AGENT_TOOL_CALLS = 40;
export const MAX_TODO_CONTINUES = 3;
export const MAX_SEARCH_RESULTS = 8;
export const MAX_FETCH_BYTES = 50_000;
export const TODO_CONTINUE_PROMPT = "Continue unfinished todos.";

export const TODO_STATUSES = ["pending", "done", "blocked"] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

export type AgentTodo = {
  id: string;
  title: string;
  status: TodoStatus;
};

export type AgentState = {
  todos: AgentTodo[];
  continueCount: number;
  skipContinue?: boolean;
  reflected?: boolean;
  usedSearch?: boolean;
  usedWrite?: boolean;
  lessonsDirty?: boolean;
  pendingInstructionPatch?: string | null;
  todoMessageId?: string;
  todoNote?: string;
};

export function parseAgentState(value: unknown): AgentState {
  const record = value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
  return {
    todos: mergeTodos([], record.todos),
    continueCount: Number.isFinite(Number(record.continueCount))
      ? Math.max(0, Math.floor(Number(record.continueCount)))
      : 0,
    skipContinue: record.skipContinue === true,
    reflected: record.reflected === true,
    usedSearch: record.usedSearch === true,
    usedWrite: record.usedWrite === true,
    lessonsDirty: record.lessonsDirty === true,
    pendingInstructionPatch:
      typeof record.pendingInstructionPatch === "string" ? record.pendingInstructionPatch : null,
    todoMessageId: typeof record.todoMessageId === "string" ? record.todoMessageId : undefined,
    todoNote: typeof record.todoNote === "string" ? record.todoNote : undefined,
  };
}

export function agentStateJson(state: AgentState): Prisma.InputJsonValue {
  return state as unknown as Prisma.InputJsonValue;
}

export function mergeTodos(existing: AgentTodo[], incoming: unknown): AgentTodo[] {
  const next = [...existing];
  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = String(row.id ?? "").trim();
    const title = String(row.title ?? "").trim();
    const status = TODO_STATUSES.includes(row.status as TodoStatus)
      ? (row.status as TodoStatus)
      : "pending";
    if (!id || !title) continue;
    const index = next.findIndex((todo) => todo.id === id);
    const merged = { id, title, status };
    if (index >= 0) next[index] = merged;
    else next.push(merged);
  }
  return next;
}

export function pendingTodos(state: AgentState): AgentTodo[] {
  return state.todos.filter((todo) => todo.status === "pending");
}

export function blockPendingTodos(state: AgentState, note: string): AgentState {
  return {
    ...state,
    todoNote: note,
    todos: state.todos.map((todo) =>
      todo.status === "pending" ? { ...todo, status: "blocked" as const } : todo,
    ),
  };
}

export function shouldSkipTodoContinue(state: AgentState, prompt: string): boolean {
  return (
    state.skipContinue === true ||
    prompt.includes("不要续跑") ||
    prompt.toLowerCase().includes("do not continue todos")
  );
}

export function isAffirmativeAnswer(answer: string): boolean {
  const text = answer.trim().toLowerCase();
  if (!text) return false;
  return /^(y|yes|ok|okay|true|同意|确认|好|可以|行)([.!,。！]*)?$/.test(text);
}

export async function persistAgentState(
  prisma: PrismaClient,
  runId: string,
  state: AgentState,
): Promise<void> {
  await prisma.run.update({
    where: { id: runId },
    data: { agentState: agentStateJson(state) },
  });
}

export async function applyInstructionPatchAfterAnswer(
  prisma: PrismaClient,
  input: { botId: string; runId: string; answer: string },
): Promise<{ applied: boolean }> {
  const run = await prisma.run.findUnique({
    where: { id: input.runId },
    select: { agentState: true, botId: true },
  });
  if (!run || run.botId !== input.botId) return { applied: false };
  const state = parseAgentState(run.agentState);
  const patch = state.pendingInstructionPatch?.trim();
  if (!patch) return { applied: false };
  const accepted = isAffirmativeAnswer(input.answer);
  if (accepted) {
    const bot = await prisma.bot.findUnique({ where: { id: input.botId }, select: { instructions: true } });
    const current = bot?.instructions?.trim() ?? "";
    const next = current.includes(patch) ? current : [current, patch].filter(Boolean).join("\n\n");
    await prisma.bot.update({ where: { id: input.botId }, data: { instructions: next } });
  }
  await persistAgentState(prisma, input.runId, {
    ...state,
    pendingInstructionPatch: null,
  });
  return { applied: accepted };
}

export async function enqueueTodoContinue(input: {
  prisma: PrismaClient;
  jobs: JobPublisher;
  run: {
    id: string;
    workspaceId: string;
    botId: string;
    threadId: string;
    userId: string;
  };
  state: AgentState;
}): Promise<{ continued: boolean; continueCount: number }> {
  const nextCount = input.state.continueCount + 1;
  const nonce = `todo-continue:${input.run.id}:${nextCount}`;
  const created = await input.prisma.$transaction(async (tx) => {
    const busy = await tx.run.findFirst({
      where: {
        botId: input.run.botId,
        status: { in: ["running", "queued", "leased"] },
        id: { not: input.run.id },
      },
      select: { id: true },
    });
    if (busy) return null;
    const task = await tx.task.create({
      data: {
        workspaceId: input.run.workspaceId,
        botId: input.run.botId,
        threadId: input.run.threadId,
        userId: input.run.userId,
        prompt: TODO_CONTINUE_PROMPT,
        status: "queued",
      },
    });
    return tx.run.create({
      data: {
        workspaceId: input.run.workspaceId,
        botId: input.run.botId,
        threadId: input.run.threadId,
        taskId: task.id,
        userId: input.run.userId,
        status: "queued",
        trigger: "todo_continue",
        clientNonce: nonce,
        agentState: agentStateJson({
          ...input.state,
          continueCount: nextCount,
          skipContinue: false,
          reflected: false,
        }),
      },
    });
  });
  if (!created) return { continued: false, continueCount: input.state.continueCount };
  await input.jobs.enqueue(runContinueJob(created.id));
  return { continued: true, continueCount: nextCount };
}
