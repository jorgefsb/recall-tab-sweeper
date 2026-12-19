import { describe, expect, it } from "vitest";
import {
  classifyTab,
  isInternalUrl,
  isRecallAppUrl,
  isSavableTab,
  isSavableUrl,
  skipReasonForUrl,
} from "../src/lib/url-filter";

describe("url / tab filtering", () => {
  it("rejects browser internal URLs", () => {
    expect(isInternalUrl("chrome://extensions")).toBe(true);
    expect(isInternalUrl("edge://settings/passwords")).toBe(true);
    expect(isInternalUrl("about:blank")).toBe(true);
    expect(isInternalUrl("chrome-extension://abc/popup.html")).toBe(true);
    expect(isSavableUrl("https://example.com")).toBe(true);
  });

  it("rejects the Recall web app itself", () => {
    expect(isRecallAppUrl("https://app.getrecall.ai/home")).toBe(true);
    expect(isRecallAppUrl("https://app.recall.it/item/card_1")).toBe(true);
    expect(isSavableUrl("https://docs.recall.it/developer/api")).toBe(true);
  });

  it("skips pinned tabs only when asked", () => {
    const tab = { id: 1, url: "https://news.ycombinator.com", pinned: true };
    expect(isSavableTab(tab, { skipPinned: true })).toBe(false);
    expect(isSavableTab(tab, { skipPinned: false })).toBe(true);
    expect(classifyTab(tab, { skipPinned: true }).skipReason).toBe("pinned");
  });

  it("never treats missing or non-http URLs as savable", () => {
    expect(skipReasonForUrl(undefined)).toBe("missing-url");
    expect(skipReasonForUrl("ftp://files.example.com/a")).toBe("unsupported-scheme");
    expect(skipReasonForUrl("file:///tmp/notes.pdf")).toBe("unsupported-scheme");
  });
});
