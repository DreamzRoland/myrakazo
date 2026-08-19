ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "allowBotSelfSkills" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "allowInstructionPatch" BOOLEAN NOT NULL DEFAULT true;
