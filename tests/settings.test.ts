import { describe, expect, it } from "vitest";
import { parseSettings, settingsEqual } from "../src/lib/settings";
import { DEFAULT_SETTINGS } from "../src/lib/types";

describe("settings persistence shape", () => {
  it("fills defaults for empty storage", () => {
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps explicit booleans, including false", () => {
    const parsed = parseSettings({
      closeActiveAfterSave: false,
      autoCloseAfterBatchSave: false,
      skipPinned: false,
    });
    expect(parsed.closeActiveAfterSave).toBe(false);
    expect(parsed.autoCloseAfterBatchSave).toBe(false);
    expect(parsed.skipPinned).toBe(false);
  });

  it("clamps pacing and timeout into the allowed range", () => {
    expect(parseSettings({ pacingMs: 10 }).pacingMs).toBe(750);
    expect(parseSettings({ pacingMs: 99_000 }).pacingMs).toBe(15_000);
    expect(parseSettings({ saveTimeoutMs: 1 }).saveTimeoutMs).toBe(15_000);
    expect(parseSettings({ saveTimeoutMs: 9_000_000 }).saveTimeoutMs).toBe(180_000);
  });

  it("round-trips a saved blob without drift", () => {
    const saved = parseSettings({
      closeActiveAfterSave: true,
      autoCloseAfterBatchSave: false,
      skipPinned: true,
      allWindows: true,
      pacingMs: 4000,
      saveTimeoutMs: 60_000,
      allowUiOnlyConfirmation: false,
    });
    expect(settingsEqual(saved, parseSettings(saved))).toBe(true);
  });
});
