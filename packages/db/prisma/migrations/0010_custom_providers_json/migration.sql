-- Multiple custom OpenAI-compatible providers, stored as a JSON array.
ALTER TABLE "deployment_settings" ADD COLUMN IF NOT EXISTS "customProvidersJson" TEXT;
