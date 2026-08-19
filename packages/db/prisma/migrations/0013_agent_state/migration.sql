-- Durable per-run agent bag for todos, continue caps, and instruction patches.
-- Do not reuse runs.checkpoint (that field is takeover).
ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "agentState" JSONB NOT NULL DEFAULT '{}';
