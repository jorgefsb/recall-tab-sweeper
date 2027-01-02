import { classifyTab, describeSkipReason } from "../lib/url-filter";
import type { ListedTab } from "../lib/types";

export async function listCandidateTabs(options: {
  allWindows: boolean;
  skipPinned: boolean;
  currentWindowId?: number;
}): Promise<ListedTab[]> {
  const query: chrome.tabs.QueryInfo = options.allWindows ? {} : { currentWindow: true };
  const tabs = await chrome.tabs.query(query);
  return tabs
    .filter((tab) => typeof tab.id === "number")
    .filter(tab => tab.pendingUrl === undefined || tab.pendingUrl === tab.url)
    .map((tab) => {
      const classified = classifyTab(tab, { skipPinned: options.skipPinned });
      return {
        id: tab.id as number,
        windowId: tab.windowId,
        url: tab.url ?? "",
        title: tab.title || tab.url || "Sin título",
        pinned: Boolean(tab.pinned),
        favIconUrl: tab.favIconUrl,
        savable: classified.savable,
        skipReason: classified.skipReason ? describeSkipReason(classified.skipReason) : undefined,
      } satisfies ListedTab;
    })
    .filter((tab) => tab.savable);
}
