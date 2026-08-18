import { describe, expect, it } from "vitest";
import { allowCrewTool } from "./crew-tools.js";

describe("allowCrewTool", () => {
  it("hides hire/assign/spawn from workers", () => {
    expect(allowCrewTool("worker", "crew.assign")).toBe(false);
    expect(allowCrewTool("worker", "crew.hire")).toBe(false);
    expect(allowCrewTool("worker", "spawn_bot")).toBe(false);
    expect(allowCrewTool("worker", "assignment.complete")).toBe(true);
    expect(allowCrewTool("worker", "crew.request")).toBe(true);
  });

  it("allows lead tools and keeps spawn for unassigned bots", () => {
    expect(allowCrewTool("lead", "crew.assign")).toBe(true);
    expect(allowCrewTool("lead", "assignment.complete")).toBe(false);
    expect(allowCrewTool(null, "spawn_bot")).toBe(true);
    expect(allowCrewTool(null, "crew.ensure")).toBe(true);
    expect(allowCrewTool(null, "crew.assign")).toBe(false);
  });
});
