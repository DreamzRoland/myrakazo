CREATE TABLE "crews" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "leadBotId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "process" TEXT NOT NULL DEFAULT 'hierarchical',
    "stateJson" JSONB NOT NULL DEFAULT '{}',
    "pendingWake" BOOLEAN NOT NULL DEFAULT false,
    "artifactRoot" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crew_members" (
    "id" TEXT NOT NULL,
    "crewId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "hiredHow" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crew_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "assignments" (
    "id" TEXT NOT NULL,
    "crewId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromBotId" TEXT NOT NULL,
    "toBotId" TEXT NOT NULL,
    "parentAssignmentId" TEXT,
    "dependsOnJson" JSONB NOT NULL DEFAULT '[]',
    "title" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "acceptance" TEXT NOT NULL DEFAULT '',
    "artifactsJson" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL,
    "progress" TEXT NOT NULL DEFAULT '',
    "resultSummary" TEXT NOT NULL DEFAULT '',
    "error" TEXT,
    "runId" TEXT,
    "leadMessageId" TEXT,
    "workerMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "crews_leadBotId_key" ON "crews"("leadBotId");
CREATE INDEX "crews_workspaceId_userId_idx" ON "crews"("workspaceId", "userId");
CREATE UNIQUE INDEX "crew_members_crewId_botId_key" ON "crew_members"("crewId", "botId");
CREATE INDEX "crew_members_botId_idx" ON "crew_members"("botId");
CREATE INDEX "assignments_crewId_status_idx" ON "assignments"("crewId", "status");
CREATE INDEX "assignments_toBotId_status_idx" ON "assignments"("toBotId", "status");
CREATE INDEX "assignments_runId_idx" ON "assignments"("runId");

ALTER TABLE "crews" ADD CONSTRAINT "crews_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crews" ADD CONSTRAINT "crews_leadBotId_fkey" FOREIGN KEY ("leadBotId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crew_members" ADD CONSTRAINT "crew_members_crewId_fkey" FOREIGN KEY ("crewId") REFERENCES "crews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crew_members" ADD CONSTRAINT "crew_members_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_crewId_fkey" FOREIGN KEY ("crewId") REFERENCES "crews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_fromBotId_fkey" FOREIGN KEY ("fromBotId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_toBotId_fkey" FOREIGN KEY ("toBotId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_parentAssignmentId_fkey" FOREIGN KEY ("parentAssignmentId") REFERENCES "assignments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
