import { describe, expect, it } from "vitest";
import {
  canCloseFromStatus,
  shouldCloseTab,
  statusAfterSave,
  tabUrlStillMatchesSaved,
} from "../src/lib/close-policy";
import type { SaveResult } from "../src/lib/types";

const confirmed: SaveResult = {
  confirmed: true,
  timedOut: false,
  cancelled: false,
  failed: false,
  alreadySaved: false,
};

describe("close policy", () => {
  it("closes only after a confirmed save when auto-close is on", () => {
    expect(
      shouldCloseTab({
        saveConfirmed: true,
        autoClose: true,
        cancelled: false,
        timedOut: false,
        failed: false,
      }),
    ).toBe(true);
  });

  it("never closes a tab after a negated save confirmation", () => {
    const failed: SaveResult = {
      confirmed: false,
      timedOut: false,
      cancelled: false,
      failed: true,
      alreadySaved: false,
      error: "Recall no pudo guardar esta dirección.",
    };
    expect(statusAfterSave(failed, true, false)).toBe("failed-kept");
    expect(
      shouldCloseTab({
        saveConfirmed: failed.confirmed,
        autoClose: true,
        cancelled: failed.cancelled,
        timedOut: failed.timedOut,
        failed: failed.failed || !failed.confirmed,
      }),
    ).toBe(false);
  });

  it("never closes a failed tab", () => {
    expect(
      shouldCloseTab({
        saveConfirmed: false,
        autoClose: true,
        cancelled: false,
        timedOut: false,
        failed: true,
      }),
    ).toBe(false);
  });

  it("never closes a timed-out tab, even if some other flag looks optimistic", () => {
    expect(
      shouldCloseTab({
        saveConfirmed: true,
        autoClose: true,
        cancelled: false,
        timedOut: true,
        failed: false,
      }),
    ).toBe(false);
  });

  it("never closes a cancelled tab", () => {
    expect(
      shouldCloseTab({
        saveConfirmed: true,
        autoClose: true,
        cancelled: true,
        timedOut: false,
        failed: false,
      }),
    ).toBe(false);
  });

  it("keeps the tab open when auto-close is off", () => {
    expect(
      shouldCloseTab({
        saveConfirmed: true,
        autoClose: false,
        cancelled: false,
        timedOut: false,
        failed: false,
      }),
    ).toBe(false);
    expect(statusAfterSave(confirmed, false, false)).toBe("saved-kept");
  });

  it("refuses to close a tab that navigated away from the saved URL", () => {
    expect(
      tabUrlStillMatchesSaved("https://example.com/a", undefined, "https://example.com/a"),
    ).toBe(true);
    expect(
      tabUrlStillMatchesSaved(
        "https://example.com/a/",
        undefined,
        "https://example.com/a?utm_source=x",
      ),
    ).toBe(true);
    expect(
      tabUrlStillMatchesSaved("https://other.example/", undefined, "https://example.com/a"),
    ).toBe(false);
    expect(
      tabUrlStillMatchesSaved("https://example.com/doc#b", undefined, "https://example.com/doc#a"),
    ).toBe(false);
    expect(tabUrlStillMatchesSaved(undefined, undefined, "https://example.com/a")).toBe(false);
    expect(
      tabUrlStillMatchesSaved(
        "https://example.com/old",
        "https://example.com/a",
        "https://example.com/a",
      ),
    ).toBe(true);
  });

  it("marks failed and cancelled statuses as not closeable", () => {
    expect(canCloseFromStatus("failed-kept")).toBe(false);
    expect(canCloseFromStatus("cancelled-kept")).toBe(false);
    expect(canCloseFromStatus("queued")).toBe(false);
    expect(canCloseFromStatus("saving")).toBe(false);
    expect(canCloseFromStatus("saved-closed")).toBe(true);
  });
});
