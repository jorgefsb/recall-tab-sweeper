import type { ExtensionResponse } from "../lib/messages";
import type { Settings } from "../lib/types";

async function send<T extends ExtensionResponse>(message: unknown): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function setMessage(text: string, kind: "ok" | "fail" | "warn" | "" = ""): void {
  const el = document.getElementById("message") as HTMLDivElement;
  el.hidden = !text;
  el.className = `banner ${kind}`.trim();
  el.textContent = text;
}

async function boot(): Promise<void> {
  const settingsRes = await send<{ ok: true; settings: Settings } | { ok: false; error: string }>({
    type: "GET_SETTINGS",
  });
  if (!settingsRes.ok) {
    setMessage(settingsRes.error, "fail");
    return;
  }
  const s = settingsRes.settings;
  (document.getElementById("close-active") as HTMLInputElement).checked = s.closeActiveAfterSave;
  (document.getElementById("auto-close-batch") as HTMLInputElement).checked = s.autoCloseAfterBatchSave;
  (document.getElementById("skip-pinned") as HTMLInputElement).checked = s.skipPinned;
  (document.getElementById("ui-only") as HTMLInputElement).checked = s.allowUiOnlyConfirmation;
  (document.getElementById("pacing") as HTMLInputElement).value = String(s.pacingMs);
  (document.getElementById("timeout") as HTMLInputElement).value = String(s.saveTimeoutMs);

  const present = await send<{ ok: true; present: boolean } | { ok: false; error: string }>({
    type: "GET_API_KEY_PRESENT",
  });
  const status = document.getElementById("key-status") as HTMLParagraphElement;
  status.textContent = present.ok && present.present ? "Hay una llave guardada en este navegador." : "No hay una llave guardada.";
}

async function saveSettings(): Promise<void> {
  const current = await send<{ ok: true; settings: Settings } | { ok: false; error: string }>({
    type: "GET_SETTINGS",
  });
  if (!current.ok) {
    setMessage(current.error, "fail");
    return;
  }
  const settings: Settings = {
    ...current.settings,
    closeActiveAfterSave: (document.getElementById("close-active") as HTMLInputElement).checked,
    autoCloseAfterBatchSave: (document.getElementById("auto-close-batch") as HTMLInputElement).checked,
    skipPinned: (document.getElementById("skip-pinned") as HTMLInputElement).checked,
    allowUiOnlyConfirmation: (document.getElementById("ui-only") as HTMLInputElement).checked,
    pacingMs: Number((document.getElementById("pacing") as HTMLInputElement).value),
    saveTimeoutMs: Number((document.getElementById("timeout") as HTMLInputElement).value),
  };
  const saved = await send<ExtensionResponse>({ type: "SAVE_SETTINGS", settings });
  setMessage(saved.ok ? "Se guardó la configuración." : saved.error, saved.ok ? "ok" : "fail");
}

document.getElementById("save-settings")?.addEventListener("click", () => {
  void saveSettings();
});
document.getElementById("save-key")?.addEventListener("click", async () => {
  const apiKey = (document.getElementById("api-key") as HTMLInputElement).value;
  const result = await send<ExtensionResponse>({ type: "SET_API_KEY", apiKey });
  setMessage(result.ok ? "La llave de API se guardó solo en este navegador." : result.error, result.ok ? "ok" : "fail");
  await boot();
});
document.getElementById("clear-key")?.addEventListener("click", async () => {
  await send({ type: "SET_API_KEY", apiKey: "" });
  (document.getElementById("api-key") as HTMLInputElement).value = "";
  setMessage("Se quitó la llave de API.", "ok");
  await boot();
});
document.getElementById("test-key")?.addEventListener("click", async () => {
  const pending = (document.getElementById("api-key") as HTMLInputElement).value.trim();
  if (pending) {
    const saved = await send<ExtensionResponse>({ type: "SET_API_KEY", apiKey: pending });
    if (!saved.ok) {
      setMessage(saved.error, "fail");
      return;
    }
  }
  const result = await send<ExtensionResponse>({ type: "TEST_API_KEY" });
  if (!result.ok) {
    setMessage(result.error, "fail");
    return;
  }
  const count = "cardCount" in result ? result.cardCount : undefined;
  setMessage(
    typeof count === "number" ? `La llave funciona. Tarjetas en Recall: ${count}.` : "La llave funciona.",
    "ok",
  );
});

void boot();
