import { emptyRunnerState, type RunnerState, type Settings } from "../lib/types";
import { API_KEY_LOCAL_KEY, SETTINGS_SYNC_KEY, parseSettings } from "../lib/settings";

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.sync.get(SETTINGS_SYNC_KEY);
  return parseSettings(stored[SETTINGS_SYNC_KEY]);
}

let settingsWrites = Promise.resolve();
export function saveSettings(settings: Partial<Settings>): Promise<Settings> {
  const result = settingsWrites.then(() => patchSettings(settings));
  settingsWrites = result.then(() => undefined, () => undefined);
  return result;
}

async function patchSettings(settings: Partial<Settings>): Promise<Settings> {
  const parsed = parseSettings({ ...await loadSettings(), ...settings });
  await chrome.storage.sync.set({ [SETTINGS_SYNC_KEY]: parsed });
  return parsed;
}

export async function loadApiKey(): Promise<string> {
  const stored = await chrome.storage.local.get(API_KEY_LOCAL_KEY);
  const value = stored[API_KEY_LOCAL_KEY];
  return typeof value === "string" ? value : "";
}

export async function saveApiKey(apiKey: string): Promise<void> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    await chrome.storage.local.remove(API_KEY_LOCAL_KEY);
    return;
  }
  await chrome.storage.local.set({ [API_KEY_LOCAL_KEY]: trimmed });
}

const RUNNER_KEY = "runnerState";

export async function loadRunnerState(): Promise<RunnerState> {
  const stored = await chrome.storage.local.get(RUNNER_KEY);
  const value = stored[RUNNER_KEY];
  if (!value || typeof value !== "object") return emptyRunnerState();
  return { ...emptyRunnerState(), ...(value as RunnerState) };
}

export async function saveRunnerState(state: RunnerState): Promise<void> {
  await chrome.storage.local.set({ [RUNNER_KEY]: state });
}
