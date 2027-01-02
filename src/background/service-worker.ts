import { shouldCloseTab, tabUrlStillMatchesSaved } from "../lib/close-policy";
import { isExtensionMessage, type ExtensionResponse } from "../lib/messages";
import { countByStatus, retryableItems, runSequentialSweep } from "../lib/queue";
import { apiKeySaveRejection, testRecallApiKey } from "../lib/recall-api";
import { interruptStaleRunner } from "../lib/runner-recovery";
import { createSaveLock, saveLockBusyMessage } from "../lib/save-lock";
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
let running = false;
const saveLock = createSaveLock();
const pauseWaiters: Array<() => void> = [];

async function recoverInterruptedSweep(): Promise<RunnerState> {
  const state = await loadRunnerState();
  if (running || saveLock.current()) return state;
  const recovered = interruptStaleRunner(state, false);
  if (!recovered) return state;
  const latest = await loadRunnerState();
  if (running || saveLock.current() || latest.lastUpdatedAt !== state.lastUpdatedAt) {
    return latest;
  }
  await persistState(recovered);
  await chrome.alarms.clear("sweeper-tick");
  return recovered;
}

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

async function persistState(state: RunnerState): Promise<void> {
  await saveRunnerState(state);
  await setBadge(state);
}

async function closeTabIfUnchanged(tabId: number, savedUrl: string): Promise<void> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return;
  if (!tabUrlStillMatchesSaved(tab.url, tab.pendingUrl, savedUrl)) {
    throw new Error("La pestaña cambió de dirección; no se cerró.");
  }
  await chrome.tabs.remove(tabId);
}

async function saveActiveTab(): Promise<ExtensionResponse> {
  if (!saveLock.tryAcquire("single")) {
    return { ok: false, error: saveLockBusyMessage(saveLock.current()) };
  }

  try {
    return await saveActiveTabLocked();
  } finally {
    saveLock.release("single");
  }
}

async function saveActiveTabLocked(): Promise<ExtensionResponse> {
  const settings = await loadSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    return { ok: false, error: "No hay una pestaña activa para guardar." };
  }
  if (!isSavableUrl(tab.url)) {
    return { ok: false, error: "No se pueden guardar páginas internas del navegador ni de Recall." };
  }

  const result = await saveUrlThroughRecall(tab.url);
  const close = shouldCloseTab({
    saveConfirmed: result.confirmed,
    autoClose: settings.closeActiveAfterSave,
    cancelled: result.cancelled,
    timedOut: result.timedOut,
    failed: result.failed || !result.confirmed,
  });

  let closed = false;
  if (close && tab.id) {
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
  if (!saveLock.tryAcquire("sweep")) {
    return { ok: false, error: saveLockBusyMessage(saveLock.current()) };
  }
  const queued = items.filter((item) => isSavableUrl(item.url)).map((item) => ({
    ...item,
    status: "queued" as const,
    error: undefined,
  }));
  if (queued.length === 0) {
    saveLock.release("sweep");
    return { ok: false, error: "Selecciona al menos una pestaña que se pueda guardar." };
  }

  running = true;
  cancelled = false;
  paused = false;

  let settings;
  try {
    settings = await loadSettings();
    const apiKey = await loadApiKey();
    if (!apiKey && !settings.allowUiOnlyConfirmation) {
      running = false;
      saveLock.release("sweep");
      return {
        ok: false,
        error: "Antes de iniciar la limpieza, agrega una llave de API de Recall en Configuración para verificar cada guardado.",
      };
    }
  } catch (error) {
    running = false;
    saveLock.release("sweep");
    throw error;
  }

  try {
    await chrome.alarms.create("sweeper-tick", { periodInMinutes: 0.5 });
  } catch (error) {
    running = false;
    saveLock.release("sweep");
    throw error;
  }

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
    running = false;
    saveLock.release("sweep");
    await chrome.alarms.clear("sweeper-tick");
    throw error;
  }

  void runSequentialSweep(
    {
      items: queued,
      autoClose,
      pacingMs: settings.pacingMs,
      saveTimeoutMs: settings.saveTimeoutMs,
    },
    {
      save: async (item) => {
        const live = await chrome.tabs.get(item.tabId).catch(() => null);
        const url = live?.url && isSavableUrl(live.url) ? live.url : item.url;
        if (!live) {
          return {
            confirmed: false,
            timedOut: false,
            cancelled: cancelled,
            failed: true,
            alreadySaved: false,
            error: "La pestaña se cerró antes de que se pudiera guardar.",
          };
        }
        return saveUrlThroughRecall(url, {
          timeoutMs: settings.saveTimeoutMs,
          isCancelled: () => cancelled,
        });
      },
      closeTab: closeTabIfUnchanged,
      onUpdate: persistState,
      isCancelled: () => cancelled,
      isPaused: () => paused,
      waitWhilePaused,
      now: () => Date.now(),
    },
  )
    .then(async (state) => {
      running = false;
      paused = false;
      cancelled = false;
      saveLock.release("sweep");
      await chrome.alarms.clear("sweeper-tick");
      await persistState({ ...state, status: "idle" });
    })
    .catch(async () => {
      running = false;
      paused = false;
      cancelled = false;
      saveLock.release("sweep");
      await chrome.alarms.clear("sweeper-tick");
      const state = await loadRunnerState();
      const recovered = interruptStaleRunner(state, false);
      if (recovered) await persistState(recovered);
    });

  return { ok: true, state: initial };
}

async function retryFailed(): Promise<ExtensionResponse> {
  const current = await recoverInterruptedSweep();
  const retry = retryableItems(current.items);
  if (retry.length === 0) {
    return { ok: false, error: "No hay pestañas fallidas para reintentar." };
  }
  return startSweep(retry, current.autoClose);
}

async function openSidePanel(): Promise<ExtensionResponse> {
  const current = await chrome.windows.getCurrent();
  if (typeof current.id !== "number") {
    return { ok: false, error: "No hay una ventana disponible para abrir el panel lateral." };
  }
  await chrome.sidePanel.open({ windowId: current.id });
  return { ok: true };
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  void recoverInterruptedSweep();
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "keepalive") return;
  port.onDisconnect.addListener(() => {
    // Side panel closed: keep any in-flight save, but do not invent success.
  });
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "save-active-tab") {
    void saveActiveTab();
    return;
  }
  if (command === "open-sweeper") {
    // sidePanel.open drops the shortcut gesture after the first await.
    if (typeof tab?.windowId === "number") {
      void chrome.sidePanel.open({ windowId: tab.windowId });
    }
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sweeper-tick" && running) {
    // Keeps the worker alive-ish during long sequential sweeps.
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isExtensionMessage(message)) return false;

  const handle = async (): Promise<ExtensionResponse> => {
    switch (message.type) {
      case "SAVE_ACTIVE":
        return saveActiveTab();
      case "LIST_TABS":
        return {
          ok: true,
          tabs: await listCandidateTabs({
            allWindows: message.allWindows,
            skipPinned: message.skipPinned,
          }),
        };
      case "START_SWEEP":
        return startSweep(message.items, message.autoClose);
      case "PAUSE_SWEEP":
        if (!running) return { ok: true, state: await recoverInterruptedSweep() };
        paused = true;
        {
          const state = await loadRunnerState();
          await persistState({ ...state, status: "paused" });
        }
        return { ok: true, state: await loadRunnerState() };
      case "RESUME_SWEEP":
        if (!running) return { ok: true, state: await recoverInterruptedSweep() };
        paused = false;
        wakePauseWaiters();
        {
          const state = await loadRunnerState();
          if (running) await persistState({ ...state, status: "running" });
        }
        return { ok: true, state: await loadRunnerState() };
      case "CANCEL_SWEEP":
        if (!running) return { ok: true, state: await recoverInterruptedSweep() };
        cancelled = true;
        paused = false;
        wakePauseWaiters();
        return { ok: true, state: await loadRunnerState() };
      case "RETRY_FAILED":
        return retryFailed();
      case "GET_RUNNER_STATE":
        return { ok: true, state: await recoverInterruptedSweep() };
      case "OPEN_SIDE_PANEL":
        return openSidePanel();
      case "GET_SETTINGS":
        return { ok: true, settings: await loadSettings() };
      case "SAVE_SETTINGS":
        return { ok: true, settings: await saveSettings(message.settings) };
      case "GET_API_KEY_PRESENT":
        return { ok: true, present: Boolean((await loadApiKey()).trim()) };
      case "SET_API_KEY": {
        const rejection = apiKeySaveRejection(message.apiKey);
        if (rejection) return { ok: false, error: rejection };
        await saveApiKey(message.apiKey);
        return { ok: true, present: Boolean(message.apiKey.trim()) };
      }
      case "TEST_API_KEY":
        {
          const result = await testRecallApiKey(await loadApiKey());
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

  void handle()
    .then(sendResponse)
    .catch(() => {
      sendResponse({
        ok: false,
        error: "No se pudo completar la operación. Vuelve a intentarlo.",
      } satisfies ExtensionResponse);
    });
  return true;
});

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
void recoverInterruptedSweep();
chrome.runtime.onStartup.addListener(() => {
  void recoverInterruptedSweep();
});
