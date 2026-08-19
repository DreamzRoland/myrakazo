import { describe, expect, it } from "vitest";
import {
  applyAssignmentEvent,
  assignmentEventFromRunOutcome,
  shouldNotifyUserForRun,
  type AssignmentStatus,
} from "./assignment-state.js";

describe("applyAssignmentEvent", () => {
  it("starts queued work and completes it", () => {
    expect(applyAssignmentEvent("queued", "start")).toBe("running");
    expect(applyAssignmentEvent("running", "complete")).toBe("done");
  });

  it("keeps dependents blocked until unlock", () => {
    expect(applyAssignmentEvent("blocked", "unlock")).toBe("queued");
    expect(applyAssignmentEvent("blocked", "start")).toBe("running");
  });

  it("records failure and allows retry", () => {
    expect(applyAssignmentEvent("running", "fail")).toBe("failed");
    expect(applyAssignmentEvent("failed", "start")).toBe("running");
  });

  it("does not reopen a done assignment", () => {
    expect(applyAssignmentEvent("done", "start")).toBe("done");
    expect(applyAssignmentEvent("done", "fail")).toBe("done");
    expect(applyAssignmentEvent("done", "cancel")).toBe("done");
  });

  it("cancels active work and freezes cancelled", () => {
    expect(applyAssignmentEvent("running", "cancel")).toBe("cancelled");
    expect(applyAssignmentEvent("cancelled", "start")).toBe("cancelled");
  });

  it("maps human-feedback and run outcomes", () => {
    expect(applyAssignmentEvent("running", "await_user")).toBe("awaiting_user");
    expect(applyAssignmentEvent("awaiting_user", "unlock")).toBe("queued");
    expect(assignmentEventFromRunOutcome("completed")).toBe("complete");
    expect(assignmentEventFromRunOutcome("failed")).toBe("fail");
  });

  it("suppresses user push for assignment-triggered runs", () => {
    expect(shouldNotifyUserForRun("assignment")).toBe(false);
    expect(shouldNotifyUserForRun("todo_continue")).toBe(false);
    expect(shouldNotifyUserForRun("user")).toBe(true);
    expect(shouldNotifyUserForRun("spawn")).toBe(true);
  });

  it("covers the Phase 1 sequential path", () => {
    const path: AssignmentStatus[] = ["queued"];
    path.push(applyAssignmentEvent(path[0]!, "block"));
    path.push(applyAssignmentEvent(path[1]!, "unlock"));
    path.push(applyAssignmentEvent(path[2]!, "start"));
    path.push(applyAssignmentEvent(path[3]!, "complete"));
    expect(path).toEqual(["queued", "blocked", "queued", "running", "done"]);
  });
});
