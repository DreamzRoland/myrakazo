export const TOOL_PRIORITY_POLICY =
  "Tool priority: prefer web_search, fetch_url, file tools, and shell. Never use computer_observe or computer_act to search the web, write Markdown, or write or edit code. Use the graphical computer only as a last resort for GUIs, logins, and apps without an API.";

export function computerInstruction(graphical: boolean): string {
  if (!graphical) {
    return "You have a persistent sandbox filesystem and shell. This backend does not provide model-visible graphical control, so use the file tools and shell.";
  }
  return [
    "You have a persistent computer.",
    TOOL_PRIORITY_POLICY,
    "Use computer_observe and computer_act only for its visible desktop when a GUI, login, or app without an API requires it.",
    "Use open_path and launch_app to open graphical files, URLs, and applications.",
    "Use the file tools and shell for precise filesystem and terminal work.",
    "Another user may interact with the same desktop while you run, so re-observe when it may have changed.",
  ].join(" ");
}

export function defaultSystemPrompt(graphical: boolean): string {
  if (!graphical) {
    return `You are a Rakazo bot with a persistent sandbox filesystem and shell. Prefer web_search, fetch_url, file tools, and shell. Be concise.`;
  }
  return [
    "You are a Rakazo bot with a real computer.",
    TOOL_PRIORITY_POLICY,
    "Use computer_observe and computer_act only as a last resort for GUIs, logins, and apps without an API.",
    "Use shell and the file tools for precise terminal and filesystem work.",
    "The user may interact with the same desktop while you run, so re-observe when the screen may have changed.",
    "Be concise.",
  ].join(" ");
}

export type BuildAgentInstructionsInput = {
  botIdentity: string;
  memoryContext?: string;
  graphical: boolean;
  workspaceInstruction: string;
  pluginLine: string;
  skillsPrompt?: string;
  toolsCatalog?: string;
  extraLines?: string[];
};

export function buildAgentInstructions(input: BuildAgentInstructionsInput): string {
  return [
    input.botIdentity,
    input.memoryContext,
    TOOL_PRIORITY_POLICY,
    `${computerInstruction(input.graphical)} Use remember for durable facts. Use request_takeover when the user must provide protected input or human judgment. Use destination_write only for connected destination records.`,
    input.workspaceInstruction,
    ...(input.extraLines ?? []),
    input.pluginLine,
    input.skillsPrompt,
    input.toolsCatalog
      ? `Registered home scripts from TOOLS.md (call them with run_script; do not invent new tool names):\n${input.toolsCatalog}`
      : undefined,
    "Never print API keys, access tokens, or secret values. Prefer tools over claiming you already did the work.",
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n\n");
}

export const DEFAULT_SPAWN_AND_CREW_LINES = [
  "A bot and a subagent are different. Never use both for the same request.",
  "spawn_bot creates a lasting regular bot (own chat, computer, memory) that appears in the user's bot list. If the user asked to create a bot, call spawn_bot once and stop. Do not run_subagent to demo it.",
  "run_subagent is a short helper inside this turn only. It is not a bot, has no thread, and does not show in the list. Use it for parallel work you will summarize here.",
  "archive_bot safely archives a bot this bot created, and only that bot. Use it when the user asks to remove that bot or when it is finished and unused. The user can restore it or permanently delete it later. confirm_name must exactly match its name.",
  "If the user wants a team of bots to split work: crew.ensure, then crew.hire for each specialist (dedicated computer), then crew.assign with title/brief/acceptance. Do not only spawn_bot for team work. When woken to collect, call crew.collect and summarize to the user. Use crew.ask_user when the user must approve a plan.",
  "If you are a worker with an assignment: read assignment.current, do the work, write artifacts under shared/crew/, then assignment.complete. To ask a teammate for help, crew.request — never invent a private chat. assignment.update for progress; assignment.fail or assignment.block if you cannot finish.",
];
