import type { JobPublisher } from "@rakazo/adapter-kit";
import {
  applyAssignmentTransition,
  createAssignment,
  enrollMember,
  ensureCrew,
  type PrismaClient,
} from "@rakazo/db";
import { spawnBot } from "./child-bots.js";

export const CREW_LEAD_TOOLS = new Set([
  "crew.hire",
  "crew.assign",
  "crew.follow_up",
  "crew.cancel",
  "crew.ask_user",
]);

export const CREW_WORKER_TOOLS = new Set([
  "assignment.current",
  "assignment.update",
  "assignment.complete",
  "assignment.fail",
  "assignment.block",
  "crew.request",
]);

export function allowCrewTool(role: "lead" | "worker" | null, name: string): boolean {
  if (CREW_WORKER_TOOLS.has(name)) return role === "worker";
  if (CREW_LEAD_TOOLS.has(name)) return role === "lead";
  if (name === "spawn_bot" || name === "archive_bot" || name === "delete_bot") return role !== "worker";
  return true;
}

export async function crewRole(
  prisma: PrismaClient,
  botId: string,
): Promise<"lead" | "worker" | null> {
  const row = await prisma.crewMember.findFirst({ where: { botId }, select: { role: true } });
  if (row?.role === "lead" || row?.role === "worker") return row.role;
  return null;
}

async function resolveMember(
  prisma: PrismaClient,
  crewId: string,
  to: string,
) {
  const members = await prisma.crewMember.findMany({
    where: { crewId },
    include: { bot: true },
  });
  return (
    members.find((member) => member.botId === to) ??
    members.find((member) => member.bot.name === to) ??
    members.find((member) => member.title === to) ??
    null
  );
}

export async function applyCrewTool(
  deps: { prisma: PrismaClient; jobs: JobPublisher; home: unknown; sandbox: unknown },
  input: {
    botId: string;
    botName: string;
    workspaceId: string;
    userId: string;
    runId: string;
    executionId: string;
    name: string;
    args: Record<string, unknown>;
  },
) {
  const role = await crewRole(deps.prisma, input.botId);
  if (!allowCrewTool(role, input.name)) {
    return { error: `tool ${input.name} is not available to this bot` };
  }

  if (input.name === "crew.ensure") {
    const crew = await ensureCrew(deps.prisma, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      leadBotId: input.botId,
      name: input.args.name ? String(input.args.name) : undefined,
      process:
        input.args.process === "sequential" || input.args.process === "hierarchical"
          ? input.args.process
          : undefined,
    });
    return { ok: true, crewId: crew.id, name: crew.name, artifactRoot: crew.artifactRoot };
  }

  if (input.name === "crew.list" || input.name === "crew.collect") {
    const crew = await deps.prisma.crew.findFirst({
      where: {
        OR: [{ leadBotId: input.botId }, { members: { some: { botId: input.botId } } }],
      },
      include: {
        members: { include: { bot: true } },
        assignments: { include: { toBot: true }, orderBy: { createdAt: "asc" } },
      },
    });
    if (!crew) return { error: "no crew" };
    return {
      ok: true,
      crewId: crew.id,
      name: crew.name,
      artifactRoot: crew.artifactRoot,
      members: crew.members.map((member) => ({
        botId: member.botId,
        name: member.bot.name,
        role: member.role,
        title: member.title,
      })),
      assignments: crew.assignments.map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        toBotId: row.toBotId,
        toName: row.toBot.name,
        progress: row.progress,
        resultSummary: row.resultSummary,
        artifacts: Array.isArray(row.artifactsJson) ? row.artifactsJson : [],
      })),
    };
  }

  const leadCrew = await deps.prisma.crew.findUnique({ where: { leadBotId: input.botId } });

  if (input.name === "crew.hire") {
    if (!leadCrew) return { error: "call crew.ensure first" };
    const spawned = await spawnBot(
      { prisma: deps.prisma, jobs: deps.jobs },
      {
        spawnedBy: {
          id: input.botId,
          name: input.botName,
          workspaceId: input.workspaceId,
          userId: input.userId,
        },
        runId: input.runId,
        spawnKey: input.executionId,
        name: String(input.args.name ?? ""),
        title: input.args.title ? String(input.args.title) : undefined,
        instructions: input.args.instructions ? String(input.args.instructions) : undefined,
        computerMode:
          input.args.computerMode === "team" || input.args.computerMode === "dedicated"
            ? input.args.computerMode
            : "dedicated",
      },
    );
    if ("error" in spawned) return spawned;
    await enrollMember(deps.prisma, {
      crewId: leadCrew.id,
      botId: spawned.botId,
      role: "worker",
      title: input.args.title ? String(input.args.title) : spawned.name,
      hiredHow: "spawned",
    });
    return { ...spawned, crewId: leadCrew.id };
  }

  if (input.name === "crew.assign" || input.name === "crew.follow_up") {
    if (!leadCrew) return { error: "call crew.ensure first" };
    const to = String(input.args.to ?? input.args.assignmentId ?? "");
    if (input.name === "crew.follow_up") {
      const existing = await deps.prisma.assignment.findFirst({
        where: { id: String(input.args.assignmentId ?? ""), crewId: leadCrew.id },
      });
      if (!existing) return { error: "assignment not found" };
      const child = await createAssignment(deps.prisma, deps.jobs, {
        crewId: leadCrew.id,
        fromBotId: input.botId,
        toBotId: existing.toBotId,
        title: existing.title,
        brief: String(input.args.brief ?? ""),
        parentAssignmentId: existing.id,
      });
      return { ok: true, assignmentId: child.id, status: child.status };
    }
    const member = await resolveMember(deps.prisma, leadCrew.id, to);
    if (!member || member.role === "lead") return { error: `unknown worker ${to}` };
    let dependsOn = Array.isArray(input.args.dependsOn)
      ? input.args.dependsOn.filter((item): item is string => typeof item === "string")
      : [];
    if (Array.isArray(input.args.dependsOnTitles)) {
      const titles = input.args.dependsOnTitles.filter((item): item is string => typeof item === "string");
      const prior = await deps.prisma.assignment.findMany({ where: { crewId: leadCrew.id } });
      dependsOn = [
        ...dependsOn,
        ...titles
          .map((title) => prior.find((row) => row.title === title)?.id)
          .filter((id): id is string => Boolean(id)),
      ];
    }
    const row = await createAssignment(deps.prisma, deps.jobs, {
      crewId: leadCrew.id,
      fromBotId: input.botId,
      toBotId: member.botId,
      title: String(input.args.title ?? "任务"),
      brief: String(input.args.brief ?? ""),
      acceptance: input.args.acceptance ? String(input.args.acceptance) : undefined,
      artifacts: Array.isArray(input.args.artifacts)
        ? input.args.artifacts.filter((item): item is string => typeof item === "string")
        : undefined,
      dependsOn,
    });
    return { ok: true, assignmentId: row.id, status: row.status, toBotId: row.toBotId };
  }

  if (input.name === "crew.cancel") {
    if (!leadCrew) return { error: "no crew" };
    const id = String(input.args.assignmentId ?? "");
    const row = await deps.prisma.assignment.findFirst({ where: { id, crewId: leadCrew.id } });
    if (!row) return { error: "assignment not found" };
    await applyAssignmentTransition(deps.prisma, deps.jobs, row.id, "cancel");
    if (row.runId) {
      await deps.prisma.run.updateMany({
        where: { id: row.runId, status: { in: ["queued", "running", "leased"] } },
        data: { status: "cancelled", completedAt: new Date() },
      });
    }
    return { ok: true, assignmentId: row.id, status: "cancelled" };
  }

  if (input.name === "crew.ask_user") {
    if (!leadCrew) return { error: "no crew" };
    const assignmentId = input.args.assignmentId ? String(input.args.assignmentId) : undefined;
    if (assignmentId) {
      const row = await deps.prisma.assignment.findFirst({
        where: { id: assignmentId, crewId: leadCrew.id },
      });
      if (row) await applyAssignmentTransition(deps.prisma, deps.jobs, row.id, "await_user");
    } else {
      const open = await deps.prisma.assignment.findFirst({
        where: { crewId: leadCrew.id, status: { in: ["queued", "running", "blocked"] } },
        orderBy: { createdAt: "desc" },
      });
      if (open) await applyAssignmentTransition(deps.prisma, deps.jobs, open.id, "await_user");
    }
    return {
      ok: true,
      ask: true,
      question: String(input.args.question ?? "请确认"),
      assignmentId: assignmentId ?? null,
    };
  }

  const membership = await deps.prisma.crewMember.findFirst({
    where: { botId: input.botId },
    include: { crew: true },
  });
  const current = await deps.prisma.assignment.findFirst({
    where: { toBotId: input.botId, status: { in: ["queued", "running", "blocked", "awaiting_user"] } },
    orderBy: { createdAt: "desc" },
    include: { toBot: true, crew: true },
  });

  if (input.name === "crew.request") {
    const crewId = current?.crewId ?? membership?.crewId;
    if (!crewId) return { error: "no crew" };
    const member = await resolveMember(deps.prisma, crewId, String(input.args.to ?? ""));
    if (!member || member.botId === input.botId) return { error: "unknown teammate" };
    const child = await createAssignment(deps.prisma, deps.jobs, {
      crewId,
      fromBotId: input.botId,
      toBotId: member.botId,
      title: String(input.args.title ?? "协作请求"),
      brief: String(input.args.brief ?? ""),
      parentAssignmentId: current?.id,
    });
    if (current) {
      await applyAssignmentTransition(deps.prisma, deps.jobs, current.id, "block", {
        error: `waiting on ${child.id}`,
      });
    }
    return { ok: true, assignmentId: child.id, status: child.status };
  }

  if (input.name === "assignment.current") {
    if (!current) return { ok: true, assignment: null };
    return {
      ok: true,
      assignment: {
        id: current.id,
        title: current.title,
        brief: current.brief,
        acceptance: current.acceptance,
        status: current.status,
        artifacts: current.artifactsJson,
      },
    };
  }

  if (!current) return { error: "no active assignment" };

  if (input.name === "assignment.update") {
    await applyAssignmentTransition(deps.prisma, deps.jobs, current.id, "start", {
      progress: String(input.args.progress ?? ""),
    });
    return { ok: true };
  }
  if (input.name === "assignment.complete") {
    const artifacts = Array.isArray(input.args.artifacts)
      ? input.args.artifacts.filter((item): item is string => typeof item === "string")
      : undefined;
    const root = current.crew.artifactRoot;
    if (artifacts?.some((path) => path.includes("..") || (root && !path.startsWith("shared/crew/")))) {
      return { error: "artifacts must stay under shared/crew/" };
    }
    await applyAssignmentTransition(deps.prisma, deps.jobs, current.id, "complete", {
      resultSummary: String(input.args.resultSummary ?? "done."),
      artifacts,
    });
    return { ok: true, status: "done" };
  }
  if (input.name === "assignment.fail") {
    await applyAssignmentTransition(deps.prisma, deps.jobs, current.id, "fail", {
      error: String(input.args.error ?? "failed"),
    });
    return { ok: true, status: "failed" };
  }
  if (input.name === "assignment.block") {
    await applyAssignmentTransition(deps.prisma, deps.jobs, current.id, "block", {
      error: String(input.args.reason ?? "blocked"),
    });
    return { ok: true, status: "blocked" };
  }

  return { error: `unknown crew tool ${input.name}` };
}

export { unlockAssignmentsAfterUserAnswer } from "@rakazo/db";
