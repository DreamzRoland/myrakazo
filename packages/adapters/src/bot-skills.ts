import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export type SkillScope = "deployment" | "bot";

export type BotSkill = {
  name: string;
  description: string;
  content: string;
  scope: SkillScope;
  botId?: string;
  filePath: string;
  sandboxPath: string;
};

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function assertSkillName(name: string): string {
  const trimmed = name.trim().toLowerCase();
  if (!NAME_RE.test(trimmed)) {
    throw new Error("Skill name must be a lowercase slug (letters, digits, dashes)");
  }
  return trimmed;
}

export function skillsRoot(dataDir: string): string {
  return path.join(dataDir, "skills");
}

export function skillDir(dataDir: string, scope: SkillScope, name: string, botId?: string): string {
  const safe = assertSkillName(name);
  if (scope === "bot") {
    if (!botId) throw new Error("botId is required for bot-scoped skills");
    return path.join(skillsRoot(dataDir), "bots", botId, safe);
  }
  return path.join(skillsRoot(dataDir), "deployment", safe);
}

function parseSkillMarkdown(raw: string, fallbackName: string): {
  name: string;
  description: string;
  content: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { name: fallbackName, description: fallbackName, content: raw.trim() };
  }
  const fm = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const name = fm.match(/^name:\s*(.+)$/m)?.[1]?.trim() || fallbackName;
  const description = fm.match(/^description:\s*(.+)$/m)?.[1]?.trim() || name;
  return { name, description, content: body };
}

export function renderSkillMarkdown(skill: { name: string; description: string; content: string }): string {
  return `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n${skill.content.trim()}\n`;
}

async function loadDir(dir: string, scope: SkillScope, botId?: string): Promise<BotSkill[]> {
  let entries: string[] = [];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }
  const skills: BotSkill[] = [];
  for (const entry of entries) {
    const file = path.join(dir, entry, "SKILL.md");
    try {
      const raw = await readFile(file, "utf8");
      const parsed = parseSkillMarkdown(raw, entry);
      const name = assertSkillName(parsed.name);
      skills.push({
        name,
        description: parsed.description,
        content: parsed.content,
        scope,
        botId,
        filePath: file,
        sandboxPath: `skills/${name}/SKILL.md`,
      });
    } catch {
      // skip invalid skill folders
    }
  }
  return skills;
}

export async function loadBotSkills(dataDir: string, botId: string): Promise<BotSkill[]> {
  const deployment = await loadDir(path.join(skillsRoot(dataDir), "deployment"), "deployment");
  const bot = await loadDir(path.join(skillsRoot(dataDir), "bots", botId), "bot", botId);
  const seen = new Set<string>();
  const merged: BotSkill[] = [];
  for (const skill of [...bot, ...deployment]) {
    if (seen.has(skill.name)) continue;
    seen.add(skill.name);
    merged.push(skill);
  }
  return merged;
}

export async function writeBotSkill(
  dataDir: string,
  input: {
    name: string;
    description: string;
    content: string;
    scope: SkillScope;
    botId?: string;
  },
): Promise<BotSkill> {
  const name = assertSkillName(input.name);
  const dir = skillDir(dataDir, input.scope, name, input.botId);
  await mkdir(dir, { recursive: true });
  const markdown = renderSkillMarkdown({
    name,
    description: input.description.trim() || name,
    content: input.content,
  });
  const filePath = path.join(dir, "SKILL.md");
  await writeFile(filePath, markdown, "utf8");
  return {
    name,
    description: input.description.trim() || name,
    content: input.content.trim(),
    scope: input.scope,
    botId: input.botId,
    filePath,
    sandboxPath: `skills/${name}/SKILL.md`,
  };
}

export async function removeBotSkill(
  dataDir: string,
  input: { name: string; scope: SkillScope; botId?: string },
): Promise<void> {
  await rm(skillDir(dataDir, input.scope, input.name, input.botId), { recursive: true, force: true });
}

/** Pi / agentskills.io system-prompt block. Locations are sandbox-relative. */
export function formatSkillsForSandbox(skills: BotSkill[]): string {
  if (skills.length === 0) return "";
  const lines = [
    "The following skills provide specialized instructions for specific tasks.",
    "They are already copied onto this computer under skills/<name>/SKILL.md.",
    "When a task matches a skill description, read that SKILL.md with read_file before acting.",
    "",
    "<available_skills>",
  ];
  for (const skill of skills) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(`    <description>${escapeXml(skill.description)}</description>`);
    lines.push(`    <location>${escapeXml(skill.sandboxPath)}</location>`);
    lines.push("  </skill>");
  }
  lines.push("</available_skills>");
  return lines.join("\n");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
