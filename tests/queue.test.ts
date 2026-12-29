import { describe, expect, it } from "vitest";
import { retryableItems, runSequentialSweep } from "../src/lib/queue";
import type { SaveResult, SweepItem } from "../src/lib/types";

function item(tabId: number, url = `https://example.com/${tabId}`): SweepItem {
  return {
    id: String(tabId),
    tabId,
    windowId: 1,
    url,
    title: `Tab ${tabId}`,
    pinned: false,
    status: "queued",
  };
}

function ok(savedUrl?: string): SaveResult {
  return {
    confirmed: true,
    timedOut: false,
    cancelled: false,
    failed: false,
    alreadySaved: false,
    cardId: "card_ok",
    savedUrl,
  };
}

function fail(error = "nope"): SaveResult {
  return {
    confirmed: false,
    timedOut: false,
    cancelled: false,
    failed: true,
    alreadySaved: false,
    error,
  };
}

describe("sequential queue", () => {
  it("saves one tab at a time", async () => {
    const inflight = { n: 0, max: 0 };
    await runSequentialSweep(
      { items: [item(1), item(2), item(3)], autoClose: false, pacingMs: 0, saveTimeoutMs: 1000 },
      {
        save: async () => {
          inflight.n += 1;
          inflight.max = Math.max(inflight.max, inflight.n);
          await new Promise((r) => setTimeout(r, 15));
          inflight.n -= 1;
          return ok();
        },
        closeTab: async () => {
          throw new Error("should not close");
        },
        onUpdate: () => undefined,
        isCancelled: () => false,
        isPaused: () => false,
        waitWhilePaused: async () => undefined,
        now: () => Date.now(),
      },
    );
    expect(inflight.max).toBe(1);
  });

  it("never closes a failed tab", async () => {
    const closed: number[] = [];
    const state = await runSequentialSweep(
      { items: [item(1), item(2)], autoClose: true, pacingMs: 0, saveTimeoutMs: 1000 },
      {
        save: async (current) => (current.tabId === 1 ? fail("Recall 500") : ok()),
        closeTab: async (tabId) => {
          closed.push(tabId);
        },
        onUpdate: () => undefined,
        isCancelled: () => false,
        isPaused: () => false,
        waitWhilePaused: async () => undefined,
        now: () => Date.now(),
      },
    );
    expect(closed).toEqual([2]);
    expect(state.items[0].status).toBe("failed-kept");
    expect(state.items[1].status).toBe("saved-closed");
  });

  it("never closes remaining tabs after cancel", async () => {
    const closed: number[] = [];
    let cancelled = false;
    const state = await runSequentialSweep(
      { items: [item(1), item(2), item(3)], autoClose: true, pacingMs: 0, saveTimeoutMs: 1000 },
      {
        save: async (current) => {
          if (current.tabId === 1) {
            cancelled = true;
            return ok();
          }
          return ok();
        },
        closeTab: async (tabId) => {
          closed.push(tabId);
        },
        onUpdate: () => undefined,
        isCancelled: () => cancelled,
        isPaused: () => false,
        waitWhilePaused: async () => undefined,
        now: () => Date.now(),
      },
    );
    expect(closed).toEqual([]);
    expect(state.items[0].status).toBe("saved-kept");
    expect(state.items[1].status).toBe("cancelled-kept");
    expect(state.items[2].status).toBe("cancelled-kept");
  });

  it("pause blocks the next save until resume", async () => {
    let paused = true;
    const waiters: Array<() => void> = [];
    const started: number[] = [];
    const run = runSequentialSweep(
      { items: [item(1), item(2)], autoClose: false, pacingMs: 0, saveTimeoutMs: 1000 },
      {
        save: async (current) => {
          started.push(current.tabId);
          return ok();
        },
        closeTab: async () => undefined,
        onUpdate: () => undefined,
        isCancelled: () => false,
        isPaused: () => paused,
        waitWhilePaused: () =>
          paused
            ? new Promise<void>((resolve) => {
                waiters.push(resolve);
              })
            : Promise.resolve(),
        now: () => Date.now(),
      },
    );

    await new Promise((r) => setTimeout(r, 30));
    expect(started).toEqual([]);
    paused = false;
    for (const wake of waiters) wake();
    const state = await run;
    expect(started).toEqual([1, 2]);
    expect(state.items.every((row) => row.status === "saved-kept")).toBe(true);
  });

  it("never closes a timed-out tab", async () => {
    const closed: number[] = [];
    const state = await runSequentialSweep(
      { items: [item(1)], autoClose: true, pacingMs: 0, saveTimeoutMs: 1000 },
      {
        save: async () => ({
          confirmed: false,
          timedOut: true,
          cancelled: false,
          failed: true,
          alreadySaved: false,
          error: "timeout",
        }),
        closeTab: async (tabId) => {
          closed.push(tabId);
        },
        onUpdate: () => undefined,
        isCancelled: () => false,
        isPaused: () => false,
        waitWhilePaused: async () => undefined,
        now: () => Date.now(),
      },
    );
    expect(closed).toEqual([]);
    expect(state.items[0].status).toBe("failed-kept");
  });

  it("passes the saved URL to closeTab and keeps the tab if close refuses", async () => {
    const closed: Array<{ tabId: number; savedUrl: string }> = [];
    const state = await runSequentialSweep(
      { items: [item(1, "https://example.com/a")], autoClose: true, pacingMs: 0, saveTimeoutMs: 1000 },
      {
        save: async () => ok("https://example.com/a"),
        closeTab: async (tabId, savedUrl) => {
          closed.push({ tabId, savedUrl });
          throw new Error("La pestaña cambió de dirección; no se cerró.");
        },
        onUpdate: () => undefined,
        isCancelled: () => false,
        isPaused: () => false,
        waitWhilePaused: async () => undefined,
        now: () => Date.now(),
      },
    );
    expect(closed).toEqual([{ tabId: 1, savedUrl: "https://example.com/a" }]);
    expect(state.items[0].status).toBe("saved-kept");
    expect(state.items[0].error).toMatch(/cambió de dirección/);
  });

  it("retryable items are failed tabs reset to queued", () => {
    const retry = retryableItems([
      { ...item(1), status: "failed-kept", error: "timeout" },
      { ...item(2), status: "saved-closed" },
    ]);
    expect(retry).toHaveLength(1);
    expect(retry[0].status).toBe("queued");
    expect(retry[0].error).toBeUndefined();
  });
});
