import { describe, expect, it } from "vitest";
import { interruptStaleRunner } from "../src/lib/runner-recovery";
import { emptyRunnerState, type SweepItem } from "../src/lib/types";

function item(status: SweepItem["status"]): SweepItem {
  return {
    id: status,
    tabId: 1,
    windowId: 1,
    url: "https://example.com",
    title: "Example",
    pinned: false,
    status,
  };
}

describe("interrupted sweep recovery", () => {
  it("does not rewrite a sweep this worker is still running", () => {
    const state = { ...emptyRunnerState(), status: "running" as const, items: [item("saving")] };
    expect(interruptStaleRunner(state, true)).toBeNull();
  });

  it("clears a stale running state and keeps unfinished tabs open", () => {
    const state = {
      ...emptyRunnerState(),
      status: "running" as const,
      currentId: "saving",
      items: [item("saved-closed"), item("saving"), item("queued")],
    };
    const recovered = interruptStaleRunner(state, false);
    expect(recovered?.status).toBe("idle");
    expect(recovered?.currentId).toBeNull();
    expect(recovered?.items.map((entry) => entry.status)).toEqual([
      "saved-closed",
      "failed-kept",
      "failed-kept",
    ]);
    expect(recovered?.items[1]?.error).toMatch(/sigue abierta/);
  });

  it("also clears a stale paused sweep", () => {
    const state = { ...emptyRunnerState(), status: "paused" as const, items: [item("queued")] };
    expect(interruptStaleRunner(state, false)?.status).toBe("idle");
  });
});
