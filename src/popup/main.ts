import { isSavableUrl } from "../lib/url-filter";
import type { ExtensionResponse } from "../lib/messages";
import type { Settings } from "../lib/types";

async function send<T extends ExtensionResponse>(message: unknown): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function setResult(text: string, kind: "ok" | "fail" | "warn" | ""): void {
  const el = document.getElementById("result") as HTMLDivElement;
  el.hidden = !text;
  el.className = `banner ${kind}`.trim();
  el.textContent = text;
}

async function refreshActiveTab(): Promise<void> {
  const label = document.getElementById("active-tab") as HTMLParagraphElement;
  const button = document.getElementById("save-active") as HTMLButtonElement;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) {
    label.textContent = "No hay una pestaña activa.";
    button.disabled = true;
    return;
  }
  if (!isSavableUrl(tab.url)) {
    label.textContent = `No se puede guardar: ${tab.title || tab.url}`;
    button.disabled = true;
    return;
  }
  label.textContent = tab.title || tab.url;
  button.disabled = false;
}

async function loadToggle(): Promise<void> {
  const response = await send<{ ok: true; settings: Settings } | { ok: false; error: string }>({
    type: "GET_SETTINGS",
  });
  if (!response.ok) return;
  const box = document.getElementById("close-after-save") as HTMLInputElement;
  box.checked = response.settings.closeActiveAfterSave;
}

async function onToggle(event: Event): Promise<void> {
  const checked = (event.target as HTMLInputElement).checked;
  const current = await send<{ ok: true; settings: Settings } | { ok: false; error: string }>({
    type: "GET_SETTINGS",
  });
  if (!current.ok) return;
  const settings: Settings = { ...current.settings, closeActiveAfterSave: checked };
  await send({ type: "SAVE_SETTINGS", settings });
}

async function onSave(): Promise<void> {
  const button = document.getElementById("save-active") as HTMLButtonElement;
  button.disabled = true;
  setResult("Guardando en Recall…", "warn");
  const response = await send<ExtensionResponse>({ type: "SAVE_ACTIVE" });
  if (!response.ok) {
    setResult(response.error, "fail");
    button.disabled = false;
    await refreshActiveTab();
    return;
  }
  if ("closed" in response && response.closed) {
    setResult("Guardada y cerrada.", "ok");
  } else {
    const alreadySaved = "alreadySaved" in response && Boolean(response.alreadySaved);
    setResult(
      alreadySaved ? "Ya estaba en Recall. La pestaña sigue abierta." : "Guardada. La pestaña sigue abierta.",
      "ok",
    );
  }
  button.disabled = false;
  await refreshActiveTab();
}

document.getElementById("save-active")?.addEventListener("click", () => {
  void onSave();
});
document.getElementById("close-after-save")?.addEventListener("change", (event) => {
  void onToggle(event);
});
async function openSweeperPanel(): Promise<void> {
  // sidePanel.open must run from this click. A message to the service worker
  // drops the user gesture, and Chrome then refuses to open the panel.
  const current = await chrome.windows.getCurrent();
  if (typeof current.id !== "number") {
    setResult("No hay una ventana disponible para abrir el panel lateral.", "fail");
    return;
  }
  try {
    await chrome.sidePanel.open({ windowId: current.id });
  } catch (error) {
    setResult(
      error instanceof Error ? error.message : "No se pudo abrir el panel de limpieza.",
      "fail",
    );
  }
}

document.getElementById("open-sweeper")?.addEventListener("click", () => {
  void openSweeperPanel();
});
document.getElementById("open-settings")?.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

void refreshActiveTab();
void loadToggle();
