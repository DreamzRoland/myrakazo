export const ASSIGNMENT_STATUSES = [
  "queued",
  "running",
  "blocked",
  "awaiting_user",
  "done",
  "failed",
  "cancelled",
] as const;

export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export type AssignmentEvent =
  | "start"
  | "complete"
  | "fail"
  | "block"
  | "await_user"
  | "unlock"
  | "cancel";

const TERMINAL: AssignmentStatus[] = ["done", "cancelled"];

export function isAssignmentStatus(value: string): value is AssignmentStatus {
  return (ASSIGNMENT_STATUSES as readonly string[]).includes(value);
}

export function applyAssignmentEvent(
  current: AssignmentStatus,
  event: AssignmentEvent,
): AssignmentStatus {
  if (current === "cancelled") return "cancelled";
  if (current === "done" && event !== "cancel") return "done";

  switch (event) {
    case "start":
      if (current === "queued" || current === "blocked" || current === "awaiting_user" || current === "failed") {
        return "running";
      }
      return current;
    case "complete":
      if (current === "running" || current === "queued") return "done";
      return current;
    case "fail":
      if (current === "running" || current === "queued" || current === "blocked") return "failed";
      return current;
    case "block":
      if (current === "running" || current === "queued") return "blocked";
      return current;
    case "await_user":
      if (current === "running" || current === "queued" || current === "blocked") return "awaiting_user";
      return current;
    case "unlock":
      if (current === "blocked" || current === "awaiting_user") return "queued";
      return current;
    case "cancel":
      if (!TERMINAL.includes(current) || current === "done") return current === "done" ? "done" : "cancelled";
      return current;
    default:
      return current;
  }
}

export function assignmentEventFromRunOutcome(outcome: "completed" | "failed"): AssignmentEvent {
  return outcome === "completed" ? "complete" : "fail";
}

export function shouldNotifyUserForRun(trigger: string): boolean {
  return trigger !== "assignment" && trigger !== "todo_continue";
}
