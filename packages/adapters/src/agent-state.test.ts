import { describe, expect, it } from "vitest";
import { isAffirmativeAnswer, mergeTodos, parseAgentState } from "./agent-state.js";

describe("agent state", () => {
  it("merges todos by id and parses json bags", () => {
    const state = parseAgentState({ todos: [{ id: "1", title: "A", status: "pending" }], continueCount: 2 });
    expect(state.continueCount).toBe(2);
    expect(mergeTodos(state.todos, [{ id: "1", title: "A", status: "done" }, { id: "2", title: "B", status: "pending" }])).toEqual([
      { id: "1", title: "A", status: "done" },
      { id: "2", title: "B", status: "pending" },
    ]);
  });

  it("treats only clear confirmations as instruction-patch consent", () => {
    expect(isAffirmativeAnswer("yes")).toBe(true);
    expect(isAffirmativeAnswer("同意")).toBe(true);
    expect(isAffirmativeAnswer("no")).toBe(false);
    expect(isAffirmativeAnswer("maybe later")).toBe(false);
  });
});
