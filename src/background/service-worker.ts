import { shouldCloseTab, tabUrlStillMatchesSaved } from "../lib/close-policy";
import { isExtensionMessage, type ExtensionResponse } from "../lib/messages";
import { countByStatus, retryableItems, runSequentialSweep } from "../lib/queue";
import { testRecallApiKey } from "../lib/recall-api";
import { isSavableUrl } from "../lib/url-filter";
import type { RunnerState, SweepItem } from "../lib/types";
import { listCandidateTabs } from "./list-tabs";
import { saveUrlThroughRecall } from "./save-tab";
import {
  loadApiKey,
  loadRunnerState,
  loadSettings,
  saveApiKey,
  saveRunnerState,
  saveSettings,
} from "./storage";

let paused = false;
let cancelled = false;
let owner: "single" | "batch" | null = null;
let latest: RunnerState | undefined;

const pauseWaiters: Array<() => void> = [];

function wakePauseWaiters(): void {
  const waiters = pauseWaiters.splice(0, pauseWaiters.length);
  for (const wake of waiters) wake();
}

function waitWhilePaused(): Promise<void> {
  if (!paused || cancelled) return Promise.resolve();
  return new Promise((resolve) => {
    pauseWaiters.push(resolve);
  });
}

async function setBadge(state: RunnerState): Promise<void> {
  const counts = countByStatus(state.items);
  const remaining = counts.queued + counts.saving;
  if (state.status === "idle" || remaining === 0) {
    await chrome.action.setBadgeText({ text: "" });
    return;
  }
  await chrome.action.setBadgeBackgroundColor({ color: "#F97316" });
  await chrome.action.setBadgeText({ text: String(remaining) });
}

async function showError(): Promise<void> {
  await chrome.action.setBadgeText({ text: "!" }).catch(() => undefined);
}

async function recoverInterrupted(): Promise<void> {
  const state = await loadRunnerState();
  if (state.status === "idle") return;
  state.status = "idle";
  state.currentId = null;
  for (const item of state.items) {
    if (item.status === "saving" || item.status === "queued") {
      item.status = "failed-kept";
      item.error = "Proceso interrumpido. Verifica la pestaña antes de reintentar.";
    }
  }
  await saveRunnerState(state);
  await chrome.alarms.clear("sweeper-tick");
  await showError();
}

let writes = recoverInterrupted();
void writes.catch(showError);

function persistState(state: RunnerState): Promise<void> {
  const snapshot: RunnerState = {
    ...state,
    status: state.status === "idle" ? "idle" : cancelled ? "cancelling" : paused ? "paused" : "running",
  };
  latest = snapshot;
  writes = writes.catch(showError).then(async () => {
    await saveRunnerState(snapshot);
    await setBadge(snapshot).catch(showError);
  });
  return writes;
}

async function closeTabIfUnchanged(tabId: number, savedUrl: string, skipPinned = false): Promise<void> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) throw new Error("La pestaña ya no está disponible.");
  if (owner === "batch" && (paused || cancelled)) throw new Error("Cierre detenido.");
  if (skipPinned && tab.pinned) throw new Error("La pestaña está fijada.");
  if (!tabUrlStillMatchesSaved(tab.url, tab.pendingUrl, savedUrl)) {
    throw new Error("La pestaña cambió de dirección; no se cerró.");
  }
  await chrome.tabs.remove(tabId);
}

async function saveActiveTab(commandTab?: chrome.tabs.Tab): Promise<ExtensionResponse> {
  const tab = commandTab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const settings = await loadSettings();
  if (!tab?.id || !tab.url) {
    return { ok: false, error: "No hay una pestaña activa para guardar." };
  }
  if (!tabUrlStillMatchesSaved(tab.url, tab.pendingUrl, tab.url)) {
    return { ok: false, error: "La pestaña está cambiando de dirección." };
  }
  if (!isSavableUrl(tab.url)) {
    return { ok: false, error: "No se pueden guardar páginas internas del navegador ni de Recall." };
  }

  const selected = tab.url;
  const selectedId = tab.id;
  const result = await saveUrlThroughRecall(selected, {
    beforeSend: async () => {
      const live = await chrome.tabs.get(selectedId);
      return tabUrlStillMatchesSaved(live.url, live.pendingUrl, selected);
    },
  });
  const close = shouldCloseTab({
    saveConfirmed: result.confirmed,
    autoClose: settings.closeActiveAfterSave,
    cancelled: result.cancelled,
    timedOut: result.timedOut,
    failed: result.failed || !result.confirmed,
  });

  let closed = false;
  if (close && result.cardId && tab.id) {
    try {
      await closeTabIfUnchanged(tab.id, result.savedUrl ?? tab.url);
      closed = true;
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Se guardó en Recall, pero no se pudo cerrar la pestaña.",
      };
    }
  }

  if (!result.confirmed) {
    return { ok: false, error: result.error || "Recall no confirmó el guardado. La pestaña sigue abierta." };
  }

  return { ok: true, tab, closed, alreadySaved: result.alreadySaved, cardId: result.cardId };
}

async function startSweep(items: SweepItem[], autoClose: boolean): Promise<ExtensionResponse> {
  await writes.catch(showError);
  const queued = items.filter((item) => isSavableUrl(item.url)).map((item) => ({
    ...item,
    status: "queued" as const,
    error: undefined,
  }));
  if (queued.length === 0) {
    return { ok: false, error: "Selecciona al menos una pestaña que se pueda guardar." };
  }

  const settings = await loadSettings();
  const apiKey = await loadApiKey();
  if (!apiKey && !settings.allowUiOnlyConfirmation) {
    return { ok: false, error: "Agrega una llave de API de Recall en Configuración." };
  }
  await chrome.alarms.create("sweeper-tick", { periodInMinutes: 0.5 });
  const initial: RunnerState = {
    status: "running",
    items: queued,
    currentId: null,
    startedAt: Date.now(),
    autoClose,
    pacingMs: settings.pacingMs,
    saveTimeoutMs: settings.saveTimeoutMs,
    lastUpdatedAt: Date.now(),
  };
  try {
    await persistState(initial);
  } catch (error) {
    await chrome.alarms.clear("sweeper-tick");
    throw error;
  }

  const sweep = runSequentialSweep(
    {
      items: queued,
      autoClose,
      pacingMs: settings.pacingMs,
      saveTimeoutMs: settings.saveTimeoutMs,
    },
    {
      save: async (item) => {
        const live = await chrome.tabs.get(item.tabId).catch(() => null);
        if (!live || !tabUrlStillMatchesSaved(live.url, live.pendingUrl, item.url) ||
            (settings.skipPinned && live.pinned)) {
          return {
            confirmed: false, timedOut: false, cancelled, failed: true, alreadySaved: false,
            error: "La pestaña cambió, está fijada o ya no está disponible.",
          };
        }
        while (paused && !cancelled) await waitWhilePaused();
        if (cancelled) throw new Error("Cancelado");
        return saveUrlThroughRecall(item.url, {
          timeoutMs: settings.saveTimeoutMs,
          isCancelled: () => cancelled,
          beforeSend: async () => {
            while (paused && !cancelled) await waitWhilePaused();
            const current = await chrome.tabs.get(item.tabId);
            return !paused && !cancelled && !(settings.skipPinned && current.pinned) &&
              tabUrlStillMatchesSaved(current.url, current.pendingUrl, item.url);
          },
        });
      },
      closeTab: (id, url) => closeTabIfUnchanged(id, url, settings.skipPinned),
      onUpdate: persistState,
      isCancelled: () => cancelled,
      isPaused: () => paused,
      waitWhilePaused,
      now: () => Date.now(),
    },
  );
  void sweep.catch(async () => {
    await writes.catch(showError);
    await recoverInterrupted();
  }).finally(async () => {
    try {
      await chrome.alarms.clear("sweeper-tick");
    } finally {
      latest = undefined;
      owner = null;
      paused = cancelled = false;
      wakePauseWaiters();
    }
  }).catch(showError);

  return { ok: true, state: latest ?? initial };
}

// Reserve the runner synchronously and transfer ownership to the background task on success.
async function exclusive(kind: NonNullable<typeof owner>, work: () => Promise<ExtensionResponse>): Promise<ExtensionResponse> {
  if (owner) return { ok: false, error: "Ya hay un guardado en curso." };
  owner = kind;
  if (kind === "batch") {
    cancelled = paused = false;
    latest = undefined;
  }
  let started = false;
  try {
    const result = await work();
    started = kind === "batch" && result.ok;
    return result;
  } finally {
    if (!started) owner = null;
  }
}

async function retryFailed(autoClose?: boolean): Promise<ExtensionResponse> {
  await writes;
  const current = await loadRunnerState();
  const retry = retryableItems(current.items);
  if (retry.length === 0) {
    return { ok: false, error: "No hay pestañas fallidas para reintentar." };
  }
  return startSweep(retry, autoClose === undefined ? current.autoClose === true : autoClose === true);
}

async function openSidePanel(windowId?: number): Promise<ExtensionResponse> {
  const current = windowId === undefined ? await chrome.windows.getCurrent() : { id: windowId };
  if (typeof current.id !== "number") {
    return { ok: false, error: "No hay una ventana disponible para abrir el panel lateral." };
  }
  await chrome.sidePanel.open({ windowId: current.id });
  return { ok: true };
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "keepalive") return;
  port.onDisconnect.addListener(() => {
    // Side panel closed: keep any in-flight save, but do not invent success.
  });
});

chrome.commands.onCommand.addListener((command, tab) => {
  const operation = command === "save-active-tab"
    ? exclusive("single", () => saveActiveTab(tab))
    : command === "open-sweeper" ? openSidePanel(tab?.windowId) : null;
  void operation?.then(result => {
    if (!result.ok) return showError();
    if (!owner) return chrome.action.setBadgeText({ text: "" });
  }).catch(showError);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sweeper-tick" && owner === "batch") {
    // Keeps the worker alive-ish during long sequential sweeps.
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isExtensionMessage(message)) return false;

  const handle = async (): Promise<ExtensionResponse> => {
    switch (message.type) {
      case "SAVE_ACTIVE":
        return exclusive("single", () => saveActiveTab());
      case "LIST_TABS":
        return {
          ok: true,
          tabs: await listCandidateTabs({
            allWindows: message.allWindows,
            skipPinned: message.skipPinned,
          }),
        };
      case "START_SWEEP":
        return exclusive("batch", () => startSweep(message.items, message.autoClose === true));
      case "PAUSE_SWEEP":
      case "RESUME_SWEEP":
      case "CANCEL_SWEEP":
        if (owner !== "batch" || latest?.status === "idle" || cancelled) {
          return { ok: false, error: "No hay una limpieza activa." };
        }
        cancelled = message.type === "CANCEL_SWEEP";
        paused = message.type === "PAUSE_SWEEP";
        if (!paused) wakePauseWaiters();
        if (!latest) return { ok: true };
        await persistState(latest);
        return { ok: true, state: await loadRunnerState() };
      case "RETRY_FAILED":
        return exclusive("batch", () => retryFailed(message.autoClose));
      case "GET_RUNNER_STATE":
        await writes;
        return { ok: true, state: await loadRunnerState() };
      case "OPEN_SIDE_PANEL":
        return openSidePanel();
      case "GET_SETTINGS":
        return { ok: true, settings: await loadSettings() };
      case "SAVE_SETTINGS":
        return { ok: true, settings: await saveSettings(message.settings) };
      case "GET_API_KEY_PRESENT":
        return { ok: true, present: Boolean((await loadApiKey()).trim()) };
      case "SET_API_KEY":
        await saveApiKey(message.apiKey);
        return { ok: true, present: Boolean(message.apiKey.trim()) };
      case "TEST_API_KEY":
        {
          const result = await testRecallApiKey(message.apiKey || await loadApiKey());
          return result.ok
            ? { ok: true, cardCount: result.cardCount }
            : { ok: false, error: result.error };
        }
      case "RECALL_APP_SAVE":
        return { ok: false, error: "La pestaña de Recall procesa este mensaje." };
      default: {
        const _never: never = message;
        return _never;
      }
    }
  };

  // Activating Recall can dismiss the popup before it receives the result.
  void handle()
    .then(response => {
      if (message.type === "SAVE_ACTIVE") {
        if (!response.ok) void showError();
        else if (!owner) void chrome.action.setBadgeText({ text: "" }).catch(showError);
      }
      sendResponse(response);
    })
    .catch(() => {
      if (message.type === "SAVE_ACTIVE") void showError();
      sendResponse({
        ok: false,
        error: "No se pudo completar la operación. Vuelve a intentarlo.",
      } satisfies ExtensionResponse);
    });
  return true;
});

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
