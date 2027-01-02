import { describe, expect, it } from "vitest";
import { createSaveLock, saveLockBusyMessage } from "../src/lib/save-lock";

describe("save lock", () => {
  it("lets only one of popup, shortcut, or sweep hold the lock", () => {
    const lock = createSaveLock();
    expect(lock.tryAcquire("sweep")).toBe(true);
    expect(lock.tryAcquire("single")).toBe(false);
    expect(lock.tryAcquire("sweep")).toBe(false);
    expect(saveLockBusyMessage(lock.current())).toMatch(/limpieza en curso/);
    lock.release("single");
    expect(lock.current()).toBe("sweep");
    lock.release("sweep");
    expect(lock.tryAcquire("single")).toBe(true);
    expect(lock.tryAcquire("sweep")).toBe(false);
    expect(saveLockBusyMessage(lock.current())).toMatch(/guardado en curso/);
  });
});
