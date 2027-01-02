import { isExtensionMessage } from "../lib/messages";
import { runAddContentFlow } from "../lib/recall-web";

// An interrupted worker can leave an earlier DOM operation alive in this tab.
let saving = false;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isExtensionMessage(message) || message.type !== "RECALL_APP_SAVE") {
    return false;
  }

  if (saving) {
    sendResponse({ ok: false, outcome: "error", detail: "Recall está procesando otra dirección." });
    return false;
  }
  saving = true;
  void runAddContentFlow(document, location.href, message.url, {
    timeoutMs: message.timeoutMs,
    confirmViaApi: message.confirmViaApi,
  })
    .finally(() => { saving = false; })
    .then((result) => {
      const ok = result.outcome === "submitted" || result.outcome === "saved" || result.outcome === "duplicate";
      sendResponse({
        ok,
        outcome: result.outcome,
        detail: result.detail,
      });
    })
    .catch(() => {
      sendResponse({
        ok: false,
        outcome: "error" as const,
        detail: "No se pudo completar la operación. Vuelve a intentarlo.",
        error: "No se pudo completar la operación. Vuelve a intentarlo.",
      });
    });

  return true;
});
