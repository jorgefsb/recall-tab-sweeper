export type SweepItemStatus =
  | "queued"
  | "saving"
  | "saved-closed"
  | "saved-kept"
  | "failed-kept"
  | "cancelled-kept";

export type RunnerStatus = "idle" | "running" | "paused" | "cancelling";

export type ConfirmationMode = "api-then-ui" | "ui-only";

export interface Settings {
  /** Single-tab mode: close the active tab after a confirmed save. */
  closeActiveAfterSave: boolean;
  /** Batch mode: close each tab after a confirmed save. */
  autoCloseAfterBatchSave: boolean;
  /** Hide pinned tabs from the sweeper list. */
  skipPinned: boolean;
  /** Include tabs from every window, not only the current one. */
  allWindows: boolean;
  /** Pause between sequential saves, in milliseconds. */
  pacingMs: number;
  /** Give up waiting for Recall confirmation after this many ms. */
  saveTimeoutMs: number;
  /**
   * When true, a missing API key still allows UI-only confirmation
   * from the Recall web app. When false, an API key is required.
   */
  allowUiOnlyConfirmation: boolean;
}

export interface SweepItem {
  id: string;
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  pinned: boolean;
  favIconUrl?: string;
  status: SweepItemStatus;
  error?: string;
  cardId?: string;
  alreadySaved?: boolean;
}

export interface RunnerState {
  status: RunnerStatus;
  items: SweepItem[];
  currentId: string | null;
  startedAt: number | null;
  autoClose: boolean;
  pacingMs: number;
  saveTimeoutMs: number;
  lastUpdatedAt: number;
}

export interface ListedTab {
  id: number;
  windowId: number;
  url: string;
  title: string;
  pinned: boolean;
  favIconUrl?: string;
  savable: boolean;
  skipReason?: string;
}

export interface SaveResult {
  confirmed: boolean;
  timedOut: boolean;
  cancelled: boolean;
  failed: boolean;
  alreadySaved: boolean;
  cardId?: string;
  error?: string;
  /** URL actually submitted to Recall; used to refuse closing a navigated tab. */
  savedUrl?: string;
}

export interface CloseDecisionInput {
  saveConfirmed: boolean;
  autoClose: boolean;
  cancelled: boolean;
  timedOut: boolean;
  failed: boolean;
}

export interface RecallCard {
  id: string;
  title?: string;
  source_url?: string;
  created_at?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  closeActiveAfterSave: true,
  autoCloseAfterBatchSave: true,
  skipPinned: true,
  allWindows: false,
  pacingMs: 2500,
  saveTimeoutMs: 90_000,
  allowUiOnlyConfirmation: true,
};

export const PACING_MIN_MS = 750;
export const PACING_MAX_MS = 15_000;
export const TIMEOUT_MIN_MS = 15_000;
export const TIMEOUT_MAX_MS = 180_000;

export function statusLabel(status: SweepItemStatus): string {
  switch (status) {
    case "queued":
      return "En espera";
    case "saving":
      return "Guardando en Recall";
    case "saved-closed":
      return "Guardada y cerrada";
    case "saved-kept":
      return "Guardada, sigue abierta";
    case "failed-kept":
      return "Falló, sigue abierta";
    case "cancelled-kept":
      return "Cancelada, sigue abierta";
    default: {
      const _never: never = status;
      return _never;
    }
  }
}

export function emptyRunnerState(): RunnerState {
  return {
    status: "idle",
    items: [],
    currentId: null,
    startedAt: null,
    autoClose: true,
    pacingMs: DEFAULT_SETTINGS.pacingMs,
    saveTimeoutMs: DEFAULT_SETTINGS.saveTimeoutMs,
    lastUpdatedAt: 0,
  };
}
