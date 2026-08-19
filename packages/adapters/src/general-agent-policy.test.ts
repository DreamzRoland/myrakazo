import { describe, expect, it } from "vitest";
import { DELEGATION_TOOL_NAMES } from "./builtin-tools.js";
import {
  DEFAULT_SPAWN_AND_CREW_LINES,
  TOOL_PRIORITY_POLICY,
  buildAgentInstructions,
  computerInstruction,
  defaultSystemPrompt,
} from "./agent-instructions.js";

describe("general agent policy", () => {
  it("puts search and files ahead of the computer and never tells research to observe first", () => {
    const instructions = buildAgentInstructions({
      botIdentity: "Chief: planner",
      graphical: true,
      workspaceInstruction: "home is private",
      pluginLine: "No plugins are connected yet.",
      extraLines: DEFAULT_SPAWN_AND_CREW_LINES,
    });

    expect(instructions).toContain(TOOL_PRIORITY_POLICY);
    expect(instructions).toMatch(/web_search/);
    expect(instructions).toMatch(/last resort/i);
    expect(instructions).not.toMatch(/observe before (coordinate|search|writing)/i);
    expect(instructions).not.toMatch(/Use computer_observe and computer_act for its visible desktop, including browsers/);
    expect(instructions.indexOf("web_search")).toBeLessThan(instructions.indexOf("computer_observe"));
  });

  it("keeps takeover and re-observe rules on a graphical computer", () => {
    const graphical = computerInstruction(true);
    expect(graphical).toMatch(/re-observe/i);
    expect(graphical).toMatch(/request_takeover|login|GUI/i);
    expect(defaultSystemPrompt(true)).toMatch(/last resort/i);
    expect(defaultSystemPrompt(false)).not.toMatch(/computer_observe/);
  });

  it("strips todo, skill, and reflect tools from subagents", () => {
    expect(DELEGATION_TOOL_NAMES.has("todo_write")).toBe(true);
    expect(DELEGATION_TOOL_NAMES.has("create_skill")).toBe(true);
    expect(DELEGATION_TOOL_NAMES.has("reflect")).toBe(true);
    expect(DELEGATION_TOOL_NAMES.has("web_search")).toBe(false);
  });
});
