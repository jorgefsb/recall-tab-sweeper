import { statusLabel, type ListedTab, type RunnerState, type Settings, type SweepItem } from "../lib/types";
import { countByStatus } from "../lib/queue";
import type { ExtensionResponse } from "../lib/messages";

chrome.runtime.connect({ name: "keepalive" });

async function send<T extends ExtensionResponse>(message: unknown): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

const selected = new Set<number>();
let listed: ListedTab[] = [];
let settings: Settings | null = null;

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Falta el elemento #${id}`);
  return el;
}

function setMessage(text: string, kind: "ok" | "fail" | "warn" | "" = ""): void {
  const el = $("message") as HTMLDivElement;
  el.hidden = !text;
  el.className = `banner ${kind}`.trim();
  el.textContent = text;
}

function renderTabs(): void {
  const list = $("tab-list");
  list.replaceChildren();
  for (const tab of listed) {
    const row = document.createElement("label");
    row.className = "item";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = selected.has(tab.id);
    box.addEventListener("change", () => {
      if (box.checked) selected.add(tab.id);
      else selected.delete(tab.id);
      $("count").textContent = `Selección: ${selected.size} de ${listed.length}`;
    });
    const icon = document.createElement("img");
    icon.alt = "";
    icon.src = tab.favIconUrl || chrome.runtime.getURL("icons/icon16.png");
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = tab.title;
    title.title = tab.url;
    const pin = document.createElement("div");
    pin.className = "tiny";
    pin.textContent = tab.pinned ? "Fijada" : "";
    row.append(box, icon, title, pin);
    list.append(row);
  }
  $("count").textContent = `Selección: ${selected.size} de ${listed.length}`;
}

function renderProgress(state: RunnerState): void {
  const list = $("progress-list");
  list.replaceChildren();
  for (const item of state.items) {
    const row = document.createElement("div");
    row.className = "item";
    const spacer = document.createElement("span");
    const icon = document.createElement("img");
    icon.alt = "";
    icon.src = item.favIconUrl || chrome.runtime.getURL("icons/icon16.png");
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = item.title;
    title.title = item.error ? `${item.url}. ${item.error}` : item.url;
    const status = document.createElement("div");
    status.className = `status ${item.status}`;
    status.textContent = statusLabel(item.status);
    row.append(spacer, icon, title, status);
    list.append(row);
  }
  const counts = countByStatus(state.items);
  const done = counts["saved-closed"] + counts["saved-kept"] + counts["failed-kept"] + counts["cancelled-kept"];
  const total = state.items.length || 1;
  ($("bar") as HTMLElement).style.width = `${Math.round((done / total) * 100)}%`;
  $("summary").textContent =
    state.status === "idle" && state.items.length === 0
      ? "En espera"
      : `${statusWord(state.status)} · ${counts["saved-closed"] + counts["saved-kept"]} guardadas · ${counts["failed-kept"]} fallidas · ${counts.queued + counts.saving} pendientes`;
}

function statusWord(status: RunnerState["status"]): string {
  switch (status) {
    case "idle":
      return "En espera";
    case "running":
      return "En curso";
    case "paused":
      return "En pausa";
    case "cancelling":
      return "Cancelando";
    default: {
      const _never: never = status;
      return _never;
    }
  }
}

async function refreshTabs(): Promise<void> {
  if (!settings) return;
  const allWindows = ($("all-windows") as HTMLInputElement).checked;
  const skipPinned = ($("skip-pinned") as HTMLInputElement).checked;
  const response = await send<{ ok: true; tabs: ListedTab[] } | { ok: false; error: string }>({
    type: "LIST_TABS",
    allWindows,
    skipPinned,
  });
  if (!response.ok) {
    setMessage(response.error, "fail");
    return;
  }
  listed = response.tabs;
  const listedIds = new Set(listed.map((tab) => tab.id));
  for (const id of [...selected]) {
    if (!listedIds.has(id)) selected.delete(id);
  }
  if (selected.size === 0) {
    for (const tab of listed) selected.add(tab.id);
  }
  renderTabs();
}

async function persistSettingsPatch(patch: Partial<Settings>): Promise<void> {
  if (!settings) return;
  settings = { ...settings, ...patch };
  const response = await send({ type: "SAVE_SETTINGS", settings: patch });
  if (!response.ok) throw new Error(response.error);
}

async function onStart(): Promise<void> {
  if (!settings) return;
  const items: SweepItem[] = listed
    .filter((tab) => selected.has(tab.id))
    .map((tab) => ({
      id: `${tab.id}:${tab.url}`,
      tabId: tab.id,
      windowId: tab.windowId,
      url: tab.url,
      title: tab.title,
      pinned: tab.pinned,
      favIconUrl: tab.favIconUrl,
      status: "queued",
    }));
  const autoClose = ($("auto-close") as HTMLInputElement).checked;
  const pacing = Number(($("pacing") as HTMLInputElement).value);
  await persistSettingsPatch({
    autoCloseAfterBatchSave: autoClose,
    pacingMs: pacing,
    allWindows: ($("all-windows") as HTMLInputElement).checked,
    skipPinned: ($("skip-pinned") as HTMLInputElement).checked,
  });
  const response = await send<ExtensionResponse>({ type: "START_SWEEP", items, autoClose });
  if (!response.ok) {
    setMessage(response.error, "fail");
    return;
  }
  setMessage("La limpieza comenzó. Puedes cerrar la ventana emergente.", "ok");
  if ("state" in response && response.state) renderProgress(response.state);
}

async function pollState(): Promise<void> {
  const response = await send<{ ok: true; state: RunnerState } | { ok: false; error: string }>({
    type: "GET_RUNNER_STATE",
  });
  if (response.ok) renderProgress(response.state);
  else setMessage(response.error, "fail");
}

async function boot(): Promise<void> {
  const response = await send<{ ok: true; settings: Settings } | { ok: false; error: string }>({
    type: "GET_SETTINGS",
  });
  if (!response.ok) {
    setMessage(response.error, "fail");
    return;
  }
  settings = response.settings;
  ($("all-windows") as HTMLInputElement).checked = settings.allWindows;
  ($("skip-pinned") as HTMLInputElement).checked = settings.skipPinned;
  ($("auto-close") as HTMLInputElement).checked = settings.autoCloseAfterBatchSave;
  ($("pacing") as HTMLInputElement).value = String(settings.pacingMs);
  await refreshTabs();
  await pollState();
}

$("select-all").addEventListener("click", () => {
  for (const tab of listed) selected.add(tab.id);
  renderTabs();
});
$("select-none").addEventListener("click", () => {
  selected.clear();
  renderTabs();
});
$("all-windows").addEventListener("change", () => {
  void persistSettingsPatch({ allWindows: ($("all-windows") as HTMLInputElement).checked }).catch(reportFailure);
  void refreshTabs().catch(reportFailure);
});
$("skip-pinned").addEventListener("change", () => {
  void persistSettingsPatch({ skipPinned: ($("skip-pinned") as HTMLInputElement).checked }).catch(reportFailure);
  void refreshTabs().catch(reportFailure);
});
$("auto-close").addEventListener("change", () => {
  void persistSettingsPatch({
    autoCloseAfterBatchSave: ($("auto-close") as HTMLInputElement).checked,
  }).catch(reportFailure);
});
$("pacing").addEventListener("change", () => {
  void persistSettingsPatch({ pacingMs: Number(($("pacing") as HTMLInputElement).value) }).catch(reportFailure);
});
$("start").addEventListener("click", () => {
  void onStart().catch(reportFailure);
});
function reportFailure(): void {
  setMessage("No se pudo completar la operación. Vuelve a intentarlo.", "fail");
}

async function control(type: string): Promise<void> {
  const response = await send(type === "RETRY_FAILED"
    ? { type, autoClose: ($("auto-close") as HTMLInputElement).checked }
    : { type });
  if (!response.ok) return setMessage(response.error, "fail");
  setMessage("");
  await pollState();
}

$("pause").addEventListener("click", () => {
  void control("PAUSE_SWEEP").catch(reportFailure);
});
$("resume").addEventListener("click", () => {
  void control("RESUME_SWEEP").catch(reportFailure);
});
$("cancel").addEventListener("click", () => {
  void control("CANCEL_SWEEP").catch(reportFailure);
});
$("retry").addEventListener("click", () => {
  void control("RETRY_FAILED").catch(reportFailure);
});
$("open-settings").addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

void boot().catch(reportFailure);
setInterval(() => {
  void pollState().catch(reportFailure);
}, 700);
