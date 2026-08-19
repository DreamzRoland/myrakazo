import type { MessageBlock, ThreadMessage } from "@rakazo/contracts";

export function projectMessages(
  events: Array<{
    seq: number;
    type: string;
    payload: unknown;
    runId?: string | null;
    createdAt: Date | string;
    id: string;
    threadId: string;
  }>,
): ThreadMessage[] {
  const messages: ThreadMessage[] = [];
  let streaming: ThreadMessage | null = null;
  const liveSubagents = new Map<string, ThreadMessage>();
  const durableSubagents = new Set<string>();
  for (const event of events) {
    const payload = asRecord(event.payload);
    const createdAt =
      typeof event.createdAt === "string" ? event.createdAt : event.createdAt.toISOString();
    if (event.type === "thread.message.created") {
      streaming = null;
      const role = (payload.role as ThreadMessage["role"]) ?? "bot";
      const blocks = (payload.blocks as MessageBlock[]) ?? [];
      for (const block of blocks) {
        if (block.kind === "subagent") {
          durableSubagents.add(block.agentId);
          liveSubagents.delete(block.agentId);
        }
        if (block.kind === "assignment") {
          durableSubagents.add(`assignment:${block.assignmentId}`);
          liveSubagents.delete(`assignment:${block.assignmentId}`);
        }
        if (block.kind === "todo") {
          durableSubagents.add(`todo:${block.runId}`);
          liveSubagents.delete(`todo:${block.runId}`);
        }
      }
      messages.push({
        id: (payload.messageId as string) ?? event.id,
        threadId: event.threadId,
        seq: event.seq,
        role,
        blocks,
        runId: event.runId ?? undefined,
        createdAt,
      });
      continue;
    }
    if (event.type === "thread.message.updated") {
      const messageId = String(payload.messageId ?? "");
      const blocks = (payload.blocks as MessageBlock[]) ?? [];
      const index = messages.findIndex((message) => message.id === messageId);
      if (index >= 0) {
        messages[index] = { ...messages[index]!, blocks, seq: event.seq };
      }
      for (const block of blocks) {
        if (block.kind === "assignment") {
          durableSubagents.add(`assignment:${block.assignmentId}`);
          liveSubagents.delete(`assignment:${block.assignmentId}`);
        }
        if (block.kind === "todo") {
          durableSubagents.add(`todo:${block.runId}`);
          liveSubagents.delete(`todo:${block.runId}`);
        }
      }
      continue;
    }
    if (event.type === "thread.progress") {
      const progressId = progressMessageId(event);
      const previousText: string =
        streaming?.id === progressId && streaming.blocks[0]?.kind === "progress"
          ? streaming.blocks[0].text
          : "";
      const text = progressMessageText(payload, previousText);
      streaming = {
        id: progressId,
        threadId: event.threadId,
        seq: event.seq,
        role: "bot",
        blocks: [{ kind: "progress", text }],
        runId: event.runId ?? undefined,
        createdAt,
      };
      continue;
    }
    if (event.type === "thread.subagent") {
      const block = subagentBlockFromPayload(payload);
      if (durableSubagents.has(block.agentId)) continue;
      liveSubagents.set(block.agentId, {
        id: `subagent:${block.agentId}`,
        threadId: event.threadId,
        seq: event.seq,
        role: "bot",
        blocks: [block],
        runId: event.runId ?? undefined,
        createdAt,
      });
      continue;
    }
    if (event.type === "assignment.updated") {
      const block = assignmentBlockFromPayload(payload);
      if (block.assignmentId) {
        liveSubagents.set(`assignment:${block.assignmentId}`, {
          id: `assignment:${block.assignmentId}`,
          threadId: event.threadId,
          seq: event.seq,
          role: "bot",
          blocks: [block],
          runId: event.runId ?? undefined,
          createdAt,
        });
      }
      continue;
    }
    if (event.type === "run.todo") {
      const block = todoBlockFromPayload(payload, event.runId);
      if (durableSubagents.has(`todo:${block.runId}`)) continue;
      if (block.runId) {
        liveSubagents.set(`todo:${block.runId}`, {
          id: `todo:${block.runId}`,
          threadId: event.threadId,
          seq: event.seq,
          role: "bot",
          blocks: [block],
          runId: event.runId ?? undefined,
          createdAt,
        });
      }
      continue;
    }
    if (
      event.type === "run.completed" ||
      event.type === "run.failed" ||
      event.type === "run.cancelled"
    ) {
      streaming = null;
    }
  }
  for (const live of liveSubagents.values()) messages.push(live);
  if (streaming) messages.push(streaming);
  return messages;
}

export function progressMessageId(event: { runId?: string | null; id?: string }): string {
  return `progress:${event.runId ?? event.id ?? "live"}`;
}

export function progressMessageText(
  payload: Record<string, unknown> | undefined,
  previousText = "",
): string {
  return typeof payload?.delta === "string"
    ? previousText + payload.delta
    : String(payload?.text ?? "");
}

export function assignmentBlockFromPayload(
  payload: Record<string, unknown>,
): Extract<MessageBlock, { kind: "assignment" }> {
  const status = payload.status;
  const allowed = [
    "queued",
    "running",
    "blocked",
    "awaiting_user",
    "done",
    "failed",
    "cancelled",
  ] as const;
  return {
    kind: "assignment",
    assignmentId: String(payload.assignmentId ?? ""),
    crewId: String(payload.crewId ?? ""),
    title: String(payload.title ?? "任务"),
    toBotId: String(payload.toBotId ?? ""),
    toName: String(payload.toName ?? ""),
    status: allowed.includes(status as (typeof allowed)[number])
      ? (status as (typeof allowed)[number])
      : "queued",
    progress: payload.progress ? String(payload.progress) : undefined,
    resultSummary: payload.resultSummary ? String(payload.resultSummary) : undefined,
    artifacts: Array.isArray(payload.artifacts)
      ? payload.artifacts.filter((item): item is string => typeof item === "string")
      : undefined,
  };
}

export function todoBlockFromPayload(
  payload: Record<string, unknown>,
  runId?: string | null,
): Extract<MessageBlock, { kind: "todo" }> {
  const items = Array.isArray(payload.items) ? payload.items : [];
  return {
    kind: "todo",
    runId: String(payload.runId ?? runId ?? ""),
    note: payload.note ? String(payload.note) : undefined,
    items: items
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => {
        const status: "pending" | "done" | "blocked" =
          item.status === "done" || item.status === "blocked" ? item.status : "pending";
        return {
          id: String(item.id ?? ""),
          title: String(item.title ?? ""),
          status,
        };
      })
      .filter((item) => item.id && item.title),
  };
}

export function subagentBlockFromPayload(
  payload: Record<string, unknown>,
): Extract<MessageBlock, { kind: "subagent" }> {
  const status = payload.status;
  return {
    kind: "subagent",
    agentId: String(payload.agentId ?? ""),
    name: String(payload.name ?? "subagent"),
    task: String(payload.task ?? ""),
    status: status === "completed" || status === "failed" ? status : "running",
    progress: payload.progress ? String(payload.progress) : undefined,
    result: payload.result ? String(payload.result) : undefined,
  };
}

export function redactSecrets(value: string, secrets: string[]): string {
  return secrets.reduce((acc, secret) => {
    if (!secret) return acc;
    return acc.split(secret).join("[redacted]");
  }, value);
}

export function containsSecret(value: unknown, secrets: string[]): boolean {
  const text = JSON.stringify(value);
  return secrets.some((secret) => secret.length > 0 && text.includes(secret));
}

export function createStreamingRedactor(secrets: string[]) {
  const values = [...new Set(secrets.filter(Boolean))].sort((a, b) => b.length - a.length);
  const maxLength = values[0]?.length ?? 0;
  let buffer = "";

  const drain = (final: boolean) => {
    if (values.length === 0) {
      const output = buffer;
      buffer = "";
      return output;
    }
    const safeStartLimit = final ? buffer.length : Math.max(0, buffer.length - maxLength + 1);
    let offset = 0;
    let output = "";
    while (offset < safeStartLimit) {
      const secret = values.find((value) => buffer.startsWith(value, offset));
      if (secret) {
        output += "[redacted]";
        offset += secret.length;
      } else {
        output += buffer[offset];
        offset += 1;
      }
    }
    buffer = buffer.slice(offset);
    return output;
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      return drain(false);
    },
    finish() {
      return drain(true);
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
