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

let windowId: number | undefined;
async function refreshActiveTab(): Promise<void> {
  const label = document.getElementById("active-tab") as HTMLParagraphElement;
  const button = document.getElementById("save-active") as HTMLButtonElement;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  windowId = tab?.windowId;
  (document.getElementById("open-sweeper") as HTMLButtonElement).disabled = windowId === undefined;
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
  if (!response.ok) throw new Error(response.error);
  const box = document.getElementById("close-after-save") as HTMLInputElement;
  box.disabled = false;
  box.checked = response.settings.closeActiveAfterSave;
}

async function onToggle(event: Event): Promise<void> {
  const box = event.target as HTMLInputElement;
  const button = document.getElementById("save-active") as HTMLButtonElement;
  box.disabled = button.disabled = true;
  try {
    const response = await send({ type: "SAVE_SETTINGS", settings: { closeActiveAfterSave: box.checked } });
    if (!response.ok) throw new Error(response.error);
  } catch {
    box.checked = !box.checked;
    reportFailure();
  } finally {
    box.disabled = false;
    await refreshActiveTab();
  }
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
  void onSave().catch(reportFailure);
});
document.getElementById("close-after-save")?.addEventListener("change", (event) => {
  void onToggle(event).catch(reportFailure);
});
document.getElementById("open-sweeper")?.addEventListener("click", () => {
  if (windowId === undefined) return reportFailure();
  void chrome.sidePanel.open({ windowId }).catch(reportFailure);
});
document.getElementById("open-settings")?.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

function reportFailure(): void {
  setResult("No se pudo completar la operación. Vuelve a intentarlo.", "fail");
}

void loadToggle().then(refreshActiveTab).catch(reportFailure);

async function checkShortcuts(): Promise<void> {
  const commands = await chrome.commands.getAll();
  const missing = commands.filter(command => !command.shortcut)
    .map(command => command.name === "open-sweeper" ? "Alt+Shift+W" :
      command.name === "save-active-tab" ? "Alt+Shift+S" : "")
    .filter(Boolean);
  const warning = document.getElementById("shortcut-warning");
  if (warning && missing.length) {
    warning.hidden = false;
    warning.textContent = `Sin asignar: ${missing.join(", ")}. Revisa los atajos de extensiones del navegador.`;
  }
}

void checkShortcuts().catch(reportFailure);
