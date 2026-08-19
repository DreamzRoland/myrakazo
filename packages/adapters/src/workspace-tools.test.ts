import { describe, expect, it } from "vitest";
import {
  applyUniqueEdit,
  grepText,
  matchGlob,
  scriptInterpreter,
} from "./workspace-tools.js";

describe("workspace tools", () => {
  it("rejects script and glob paths that escape the home", () => {
    expect(matchGlob("*.py", "tools/sum.py")).toBe(true);
    expect(matchGlob("tools/*.py", "notes/sum.py")).toBe(false);
    expect(scriptInterpreter("tools/sum.py")).toEqual({ argv: ["python3", "tools/sum.py"] });
    expect(scriptInterpreter("../host.py")).toMatchObject({ argv: ["python3", "../host.py"] });
    expect(scriptInterpreter("notes/plan.md")).toMatchObject({ error: expect.any(String) });
  });

  it("edits only when old_string is unique and skips binary grep", () => {
    expect(applyUniqueEdit("a b a", "a", "x")).toMatchObject({ error: "old_string is not unique" });
    expect(applyUniqueEdit("hello world", "world", "there")).toEqual({ content: "hello there" });
    const hits: Array<{ path: string; line: number; text: string }> = [];
    expect(grepText("bin.dat", Uint8Array.from([1, 0, 2]), "x", hits).skipped).toBe("binary file");
    grepText("a.py", new TextEncoder().encode("one\nneedle\nthree"), "needle", hits);
    expect(hits).toEqual([{ path: "a.py", line: 2, text: "needle" }]);
  });
});
