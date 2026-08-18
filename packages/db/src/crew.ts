import { runContinueJob, type JobPublisher } from "@rakazo/adapter-kit";
import type { MessageBlock } from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import {
  type AssignmentEvent,
  type AssignmentStatus,
  applyAssignmentEvent,
  assignmentEventFromRunOutcome,
  isAssignmentStatus,
} from "./assignment-state.js";
import { appendEvent } from "./events.js";
import { createThreadMessage } from "./messages.js";

export { applyAssignmentEvent, isAssignmentStatus, shouldNotifyUserForRun } from "./assignment-state.js";

type JsonList = string[];

function asStringList(value: unknown): JsonList {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export async function ensureCrew(
  prisma: PrismaClient,
  input: {
    workspaceId: string;
    userId: string;
    leadBotId: string;
    name?: string;
    process?: "hierarchical" | "sequential";
  },
) {
  const existing = await prisma.crew.findUnique({ where: { leadBotId: input.leadBotId } });
  if (existing) return existing;
  const created = await prisma.crew.create({
    data: {
      workspaceId: input.workspaceId,
      userId: input.userId,
      leadBotId: input.leadBotId,
      name: input.name?.trim() || "团队",
      process: input.process ?? "hierarchical",
      artifactRoot: "shared/crew/pending/",
    },
  });
  const withRoot = await prisma.crew.update({
    where: { id: created.id },
    data: { artifactRoot: `shared/crew/${created.id}/` },
  });
  await prisma.crewMember.create({
    data: {
      crewId: withRoot.id,
      botId: input.leadBotId,
      role: "lead",
      title: "lead",
      hiredHow: "enrolled",
    },
  });
  return withRoot;
}

export async function enrollMember(
  prisma: PrismaClient,
  input: {
    crewId: string;
    botId: string;
    role: "lead" | "worker";
    title?: string;
    hiredHow: "spawned" | "enrolled";
  },
) {
  return prisma.crewMember.upsert({
    where: { crewId_botId: { crewId: input.crewId, botId: input.botId } },
    update: { role: input.role, title: input.title ?? "" },
    create: {
      crewId: input.crewId,
      botId: input.botId,
      role: input.role,
      title: input.title ?? "",
      hiredHow: input.hiredHow,
    },
  });
}

export async function createAssignment(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  input: {
    crewId: string;
    fromBotId: string;
    toBotId: string;
    title: string;
    brief: string;
    acceptance?: string;
    artifacts?: string[];
    dependsOn?: string[];
    parentAssignmentId?: string;
  },
) {
  const crew = await prisma.crew.findUniqueOrThrow({ where: { id: input.crewId } });
  const deps = input.dependsOn ?? [];
  const blocked = deps.length > 0 ? await hasOpenDependencies(prisma, deps) : false;
  const row = await prisma.assignment.create({
    data: {
      crewId: crew.id,
      workspaceId: crew.workspaceId,
      userId: crew.userId,
      fromBotId: input.fromBotId,
      toBotId: input.toBotId,
      parentAssignmentId: input.parentAssignmentId,
      dependsOnJson: deps,
      title: input.title,
      brief: input.brief,
      acceptance: input.acceptance ?? "",
      artifactsJson: input.artifacts ?? [],
      status: blocked ? "blocked" : "queued",
    },
  });
  await publishAssignmentCard(prisma, row.id);
  if (!blocked) {
    await startAssignmentRun(prisma, jobs, row.id);
  }
  return prisma.assignment.findUniqueOrThrow({ where: { id: row.id } });
}

async function hasOpenDependencies(prisma: PrismaClient, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return false;
  const open = await prisma.assignment.count({
    where: { id: { in: ids }, status: { not: "done" } },
  });
  return open > 0;
}

export async function applyAssignmentTransition(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  assignmentId: string,
  event: AssignmentEvent,
  patch: {
    progress?: string;
    resultSummary?: string;
    error?: string | null;
    artifacts?: string[];
    runId?: string | null;
  } = {},
) {
  const row = await prisma.assignment.findUniqueOrThrow({ where: { id: assignmentId } });
  if (!isAssignmentStatus(row.status)) throw new Error(`invalid assignment status ${row.status}`);
  const status = applyAssignmentEvent(row.status, event);
  const completedAt = status === "done" || status === "failed" || status === "cancelled" ? new Date() : null;
  await prisma.assignment.update({
    where: { id: assignmentId },
    data: {
      status,
      progress: patch.progress ?? row.progress,
      resultSummary: patch.resultSummary ?? row.resultSummary,
      ...(patch.error === undefined ? {} : { error: patch.error }),
      ...(patch.artifacts ? { artifactsJson: patch.artifacts } : {}),
      runId: patch.runId === undefined ? row.runId : patch.runId,
      completedAt: completedAt ?? row.completedAt,
    },
  });
  await publishAssignmentCard(prisma, assignmentId);
  if (status === "done") {
    await unlockDependents(prisma, jobs, assignmentId);
  }
  if (status === "done" || status === "failed" || status === "blocked" || status === "awaiting_user") {
    await wakeLead(prisma, jobs, row.crewId);
  }
  return prisma.assignment.findUniqueOrThrow({ where: { id: assignmentId } });
}

export async function onAssignmentRunFinalized(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  input: { runId: string; outcome: "completed" | "failed"; summary?: string },
) {
  const row = await prisma.assignment.findFirst({ where: { runId: input.runId } });
  if (!row) return null;
  return applyAssignmentTransition(prisma, jobs, row.id, assignmentEventFromRunOutcome(input.outcome), {
    resultSummary: input.summary,
    error: input.outcome === "failed" ? input.summary : null,
  });
}

export async function startAssignmentRun(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  assignmentId: string,
) {
  const row = await prisma.assignment.findUniqueOrThrow({
    where: { id: assignmentId },
    include: { toBot: { include: { thread: true } } },
  });
  const threadId = row.toBot.thread?.id;
  if (!threadId) throw new Error("worker bot has no thread");
  const attempt = (row.runId ? 2 : 1);
  const clientNonce = `assignment:${row.id}:${attempt}`;
  const existing = await prisma.run.findUnique({
    where: { workspaceId_clientNonce: { workspaceId: row.workspaceId, clientNonce } },
  });
  if (!row.workerMessageId) {
    const workerCard = await createThreadMessage(prisma, {
      threadId,
      role: "user",
      blocks: [
        {
          kind: "assignment",
          assignmentId: row.id,
          crewId: row.crewId,
          title: row.title,
          toBotId: row.toBotId,
          toName: row.toBot.name,
          status: "running",
          progress: row.progress || undefined,
        },
        { kind: "text", text: row.brief },
      ],
    });
    await prisma.assignment.update({
      where: { id: row.id },
      data: { workerMessageId: workerCard.id },
    });
  }
  const run =
    existing ??
    (await prisma.$transaction(async (tx) => {
      const task = await tx.task.create({
        data: {
          workspaceId: row.workspaceId,
          botId: row.toBotId,
          threadId,
          userId: row.userId,
          prompt: row.brief,
          status: "queued",
        },
      });
      return tx.run.create({
        data: {
          workspaceId: row.workspaceId,
          botId: row.toBotId,
          threadId,
          taskId: task.id,
          userId: row.userId,
          status: "queued",
          trigger: "assignment",
          clientNonce,
        },
      });
    }));
  await prisma.assignment.update({
    where: { id: row.id },
    data: { runId: run.id, status: applyAssignmentEvent(isAssignmentStatus(row.status) ? row.status : "queued", "start") },
  });
  await publishAssignmentCard(prisma, row.id);
  if (jobs) await jobs.enqueue(runContinueJob(run.id));
  return run;
}

export async function wakeLead(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  crewId: string,
) {
  const crew = await prisma.crew.findUniqueOrThrow({
    where: { id: crewId },
    include: { leadBot: { include: { thread: true } } },
  });
  const threadId = crew.leadBot.thread?.id;
  if (!threadId) return { skipped: "no-thread" as const };
  const busy = await prisma.run.findFirst({
    where: { botId: crew.leadBotId, status: { in: ["running", "queued", "leased"] } },
    select: { id: true },
  });
  if (busy) {
    await prisma.crew.update({ where: { id: crewId }, data: { pendingWake: true } });
    return { skipped: "lead-busy" as const };
  }
  const nonce = `assignment-wake:${crewId}:${Date.now()}`;
  const run = await prisma.$transaction(async (tx) => {
    const task = await tx.task.create({
      data: {
        workspaceId: crew.workspaceId,
        botId: crew.leadBotId,
        threadId,
        userId: crew.userId,
        prompt: "Collect crew assignment updates.",
        status: "queued",
      },
    });
    return tx.run.create({
      data: {
        workspaceId: crew.workspaceId,
        botId: crew.leadBotId,
        threadId,
        taskId: task.id,
        userId: crew.userId,
        status: "queued",
        trigger: "assignment",
        clientNonce: nonce,
      },
    });
  });
  await prisma.crew.update({ where: { id: crewId }, data: { pendingWake: false } });
  if (jobs) await jobs.enqueue(runContinueJob(run.id));
  return { runId: run.id };
}

export async function unlockAssignmentsAfterUserAnswer(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  leadBotId: string,
  answer: string,
) {
  const crew = await prisma.crew.findUnique({ where: { leadBotId } });
  if (!crew) return;
  const waiting = await prisma.assignment.findMany({
    where: { crewId: crew.id, status: "awaiting_user" },
  });
  for (const row of waiting) {
    await applyAssignmentTransition(prisma, jobs, row.id, "unlock", {
      resultSummary: answer.slice(0, 500),
    });
  }
}

export async function flushPendingLeadWake(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  leadBotId: string,
) {
  const crew = await prisma.crew.findUnique({ where: { leadBotId } });
  if (!crew?.pendingWake) return null;
  return wakeLead(prisma, jobs, crew.id);
}

async function unlockDependents(
  prisma: PrismaClient,
  jobs: JobPublisher | undefined,
  doneId: string,
) {
  const candidates = await prisma.assignment.findMany({
    where: { status: "blocked" },
  });
  for (const row of candidates) {
    const deps = asStringList(row.dependsOnJson);
    if (!deps.includes(doneId)) continue;
    if (await hasOpenDependencies(prisma, deps)) continue;
    await applyAssignmentTransition(prisma, jobs, row.id, "unlock");
    await startAssignmentRun(prisma, jobs, row.id);
  }
}

async function publishAssignmentCard(prisma: PrismaClient, assignmentId: string) {
  const row = await prisma.assignment.findUniqueOrThrow({
    where: { id: assignmentId },
    include: { toBot: true, crew: { include: { leadBot: { include: { thread: true } } } } },
  });
  const threadId = row.crew.leadBot.thread?.id;
  if (!threadId || !isAssignmentStatus(row.status)) return;
  const block: MessageBlock = {
    kind: "assignment",
    assignmentId: row.id,
    crewId: row.crewId,
    title: row.title,
    toBotId: row.toBotId,
    toName: row.toBot.name,
    status: row.status,
    progress: row.progress || undefined,
    resultSummary: row.resultSummary || undefined,
    artifacts: asStringList(row.artifactsJson),
  };
  if (row.leadMessageId) {
    await prisma.message.update({
      where: { id: row.leadMessageId },
      data: { blocks: [block] },
    });
    await appendEvent(prisma, {
      workspaceId: row.workspaceId,
      threadId,
      botId: row.crew.leadBotId,
      type: "thread.message.updated",
      payload: { messageId: row.leadMessageId, role: "bot", blocks: [block] },
    });
  } else {
    const message = await createThreadMessage(prisma, {
      threadId,
      role: "bot",
      blocks: [block],
    });
    await prisma.assignment.update({
      where: { id: row.id },
      data: { leadMessageId: message.id },
    });
    await appendEvent(prisma, {
      workspaceId: row.workspaceId,
      threadId,
      botId: row.crew.leadBotId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks: [block] },
    });
  }
  await appendEvent(prisma, {
    workspaceId: row.workspaceId,
    threadId,
    botId: row.crew.leadBotId,
    type: "assignment.updated",
    payload: {
      assignmentId: row.id,
      crewId: row.crewId,
      status: row.status,
      progress: row.progress,
      resultSummary: row.resultSummary,
    },
  });
}
