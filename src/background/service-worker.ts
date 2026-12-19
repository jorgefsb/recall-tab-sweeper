import { shouldCloseTab } from "../lib/close-policy";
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
let running = false;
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
  await chrome.action.setBadgeBackgroundColor({ color: "#4d8dff" });
  await chrome.action.setBadgeText({ text: String(remaining) });
}

async function persistState(state: RunnerState): Promise<void> {
  await saveRunnerState(state);
  await setBadge(state);
}

async function closeTabSafe(tabId: number): Promise<void> {
  await chrome.tabs.remove(tabId);
}

async function saveActiveTab(): Promise<ExtensionResponse> {
  const settings = await loadSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    return { ok: false, error: "No active tab to save." };
  }
  if (!isSavableUrl(tab.url)) {
    return { ok: false, error: "This tab cannot be saved (internal or Recall app page)." };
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
      await closeTabSafe(tab.id);
      closed = true;
    } catch (error) {
      return {
        ok: false,
        error: `Saved, but the tab could not be closed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
  }

  if (!result.confirmed) {
    return { ok: false, error: result.error || "Recall did not confirm the save. Tab kept open." };
  }

  return { ok: true, tab, closed, alreadySaved: result.alreadySaved, cardId: result.cardId };
}

async function startSweep(items: SweepItem[], autoClose: boolean): Promise<ExtensionResponse> {
  if (running) {
    return { ok: false, error: "A sweep is already running. Pause or cancel it first." };
  }
  const queued = items.filter((item) => isSavableUrl(item.url)).map((item) => ({
    ...item,
    status: "queued" as const,
    error: undefined,
  }));
  if (queued.length === 0) {
    return { ok: false, error: "No savable tabs selected." };
  }

  const settings = await loadSettings();
  const apiKey = await loadApiKey();
  if (!apiKey && !settings.allowUiOnlyConfirmation) {
    return {
      ok: false,
      error: "Add a Recall API key in Settings before sweeping. It is used to verify each save.",
    };
  }

  cancelled = false;
  paused = false;
  running = true;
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
  await persistState(initial);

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
            error: "Tab was closed before it could be saved.",
          };
        }
        return saveUrlThroughRecall(url, {
          timeoutMs: settings.saveTimeoutMs,
          isCancelled: () => cancelled,
        });
      },
      closeTab: closeTabSafe,
      onUpdate: persistState,
      isCancelled: () => cancelled,
      isPaused: () => paused,
      waitWhilePaused,
      now: () => Date.now(),
    },
  ).then(async (state) => {
    running = false;
    paused = false;
    cancelled = false;
    await chrome.alarms.clear("sweeper-tick");
    await persistState({ ...state, status: "idle" });
  });

  return { ok: true, state: initial };
}

async function retryFailed(): Promise<ExtensionResponse> {
  const current = await loadRunnerState();
  const retry = retryableItems(current.items);
  if (retry.length === 0) {
    return { ok: false, error: "No failed tabs to retry." };
  }
  return startSweep(retry, current.autoClose);
}

async function openSidePanel(): Promise<ExtensionResponse> {
  const current = await chrome.windows.getCurrent();
  if (typeof current.id !== "number") {
    return { ok: false, error: "No window to attach the side panel to." };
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

chrome.commands.onCommand.addListener((command) => {
  if (command === "save-active-tab") {
    void saveActiveTab();
    return;
  }
  if (command === "open-sweeper") {
    void openSidePanel();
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
        paused = true;
        {
          const state = await loadRunnerState();
          await persistState({ ...state, status: "paused" });
        }
        return { ok: true, state: await loadRunnerState() };
      case "RESUME_SWEEP":
        paused = false;
        wakePauseWaiters();
        {
          const state = await loadRunnerState();
          if (running) await persistState({ ...state, status: "running" });
        }
        return { ok: true, state: await loadRunnerState() };
      case "CANCEL_SWEEP":
        cancelled = true;
        paused = false;
        wakePauseWaiters();
        return { ok: true, state: await loadRunnerState() };
      case "RETRY_FAILED":
        return retryFailed();
      case "GET_RUNNER_STATE":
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
          const result = await testRecallApiKey(await loadApiKey());
          return result.ok
            ? { ok: true, cardCount: result.cardCount }
            : { ok: false, error: result.error };
        }
      case "RECALL_APP_SAVE":
        return { ok: false, error: "This message is handled in the Recall app tab." };
      default: {
        const _never: never = message;
        return _never;
      }
    }
  };

  void handle()
    .then(sendResponse)
    .catch((error: unknown) => {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      } satisfies ExtensionResponse);
    });
  return true;
});

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
