-- Deployable custom OpenAI-compatible provider settings (web-configurable).
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customLlmBaseUrl" TEXT;
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customLlmDisplayName" TEXT;
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customLlmModels" TEXT;
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customLlmVision" BOOLEAN;
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customLlmReasoning" BOOLEAN;
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customLlmContext" INTEGER;
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customLlmMaxTokens" INTEGER;
