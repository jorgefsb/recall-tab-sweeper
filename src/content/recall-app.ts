import { isExtensionMessage } from "../lib/messages";
import { runAddContentFlow, type UiOutcome } from "../lib/recall-web";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isExtensionMessage(message) || message.type !== "RECALL_APP_SAVE") {
    return false;
  }

  void runAddContentFlow(document, location.href, message.url, {
    timeoutMs: message.timeoutMs,
  })
    .then((result) => {
      const ok = result.outcome === "saved" || result.outcome === "duplicate";
      sendResponse({
        ok,
        outcome: result.outcome as UiOutcome,
        detail: result.detail,
      });
    })
    .catch((error: unknown) => {
      sendResponse({
        ok: false,
        outcome: "error" as const,
        detail: error instanceof Error ? error.message : String(error),
        error: error instanceof Error ? error.message : String(error),
      });
    });

  return true;
});
