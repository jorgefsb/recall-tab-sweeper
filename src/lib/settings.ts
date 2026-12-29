import {
  DEFAULT_SETTINGS,
  PACING_MAX_MS,
  PACING_MIN_MS,
  TIMEOUT_MAX_MS,
  TIMEOUT_MIN_MS,
  type Settings,
} from "./types";

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function parseSettings(raw: unknown): Settings {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    closeActiveAfterSave: asBoolean(
      source.closeActiveAfterSave,
      DEFAULT_SETTINGS.closeActiveAfterSave,
    ),
    autoCloseAfterBatchSave: asBoolean(
      source.autoCloseAfterBatchSave,
      DEFAULT_SETTINGS.autoCloseAfterBatchSave,
    ),
    skipPinned: asBoolean(source.skipPinned, DEFAULT_SETTINGS.skipPinned),
    allWindows: asBoolean(source.allWindows, DEFAULT_SETTINGS.allWindows),
    pacingMs: clampNumber(
      source.pacingMs,
      PACING_MIN_MS,
      PACING_MAX_MS,
      DEFAULT_SETTINGS.pacingMs,
    ),
    saveTimeoutMs: clampNumber(
      source.saveTimeoutMs,
      TIMEOUT_MIN_MS,
      TIMEOUT_MAX_MS,
      DEFAULT_SETTINGS.saveTimeoutMs,
    ),
    allowUiOnlyConfirmation: asBoolean(
      source.allowUiOnlyConfirmation,
      DEFAULT_SETTINGS.allowUiOnlyConfirmation,
    ),
  };
}

export function settingsEqual(a: Settings, b: Settings): boolean {
  return (
    a.closeActiveAfterSave === b.closeActiveAfterSave &&
    a.autoCloseAfterBatchSave === b.autoCloseAfterBatchSave &&
    a.skipPinned === b.skipPinned &&
    a.allWindows === b.allWindows &&
    a.pacingMs === b.pacingMs &&
    a.saveTimeoutMs === b.saveTimeoutMs &&
    a.allowUiOnlyConfirmation === b.allowUiOnlyConfirmation
  );
}

export const SETTINGS_SYNC_KEY = "settings";
export const API_KEY_LOCAL_KEY = "recallApiKey";
