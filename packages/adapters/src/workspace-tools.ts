export const MAX_GREP_HITS = 50;
export const MAX_GREP_FILE_BYTES = 256_000;
export const MAX_GLOB_HITS = 50;

const SCRIPT_EXTENSIONS = [".py", ".js", ".sh"] as const;

export function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/");
  let source = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!;
    if (char === "*" && normalized[index + 1] === "*") {
      source += ".*";
      index += 1;
      if (normalized[index + 1] === "/") index += 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  source += "$";
  return new RegExp(source);
}

export function matchGlob(pattern: string, filePath: string): boolean {
  const path = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const variants = [pattern, pattern.replace(/^\.\//, "")];
  if (!pattern.includes("/")) variants.push(`**/${pattern}`);
  return variants.some((item) => globToRegExp(item).test(path));
}

export function applyUniqueEdit(
  content: string,
  oldString: string,
  newString: string,
): { content: string } | { error: string } {
  if (!oldString) return { error: "old_string is required" };
  const count = content.split(oldString).length - 1;
  if (count === 0) return { error: "old_string was not found" };
  if (count > 1) return { error: "old_string is not unique" };
  return { content: content.replace(oldString, newString) };
}

export function scriptInterpreter(path: string): { argv: string[] } | { error: string } {
  const lower = path.replace(/\\/g, "/").toLowerCase();
  if (lower.includes("\0")) return { error: "invalid script path" };
  const ext = SCRIPT_EXTENSIONS.find((item) => lower.endsWith(item));
  if (!ext) return { error: "run_script only allows .py, .js, or .sh files in the bot home" };
  if (ext === ".py") return { argv: ["python3", path] };
  if (ext === ".js") return { argv: ["node", path] };
  return { argv: ["bash", path] };
}

export type GrepHit = { path: string; line: number; text: string };

export function grepText(
  path: string,
  content: Uint8Array,
  pattern: string,
  hits: GrepHit[],
  limit = MAX_GREP_HITS,
): { error?: string; skipped?: string } {
  if (hits.length >= limit) return {};
  if (content.byteLength > MAX_GREP_FILE_BYTES) return { skipped: "file too large" };
  if (content.includes(0)) return { skipped: "binary file" };
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, "g");
  } catch {
    return { error: "invalid grep pattern" };
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(content);
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    regex.lastIndex = 0;
    if (!regex.test(line)) continue;
    hits.push({ path, line: index + 1, text: line.slice(0, 240) });
    if (hits.length >= limit) break;
  }
  return {};
}

export function appendToolsMarkdown(
  existing: string,
  entry: { name: string; path: string; description: string },
): string {
  const line = `- ${entry.name}: ${entry.path} — ${entry.description}`;
  const body = existing.trim();
  if (body.includes(`- ${entry.name}:`)) {
    return body
      .split(/\r?\n/)
      .map((row) => (row.startsWith(`- ${entry.name}:`) ? line : row))
      .join("\n")
      .concat("\n");
  }
  const header = body || "# TOOLS\n";
  return `${header.replace(/\s*$/, "")}\n${line}\n`;
}
