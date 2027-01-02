import type { ListedTab, RunnerState, Settings, SweepItem } from "./types";

export type ExtensionMessage =
  | { type: "SAVE_ACTIVE" }
  | { type: "LIST_TABS"; allWindows: boolean; skipPinned: boolean }
  | { type: "START_SWEEP"; items: SweepItem[]; autoClose: boolean }
  | { type: "PAUSE_SWEEP" }
  | { type: "RESUME_SWEEP" }
  | { type: "CANCEL_SWEEP" }
  | { type: "RETRY_FAILED"; autoClose?: boolean }
  | { type: "GET_RUNNER_STATE" }
  | { type: "OPEN_SIDE_PANEL" }
  | { type: "GET_SETTINGS" }
  | { type: "SAVE_SETTINGS"; settings: Partial<Settings> }
  | { type: "GET_API_KEY_PRESENT" }
  | { type: "SET_API_KEY"; apiKey: string }
  | { type: "TEST_API_KEY"; apiKey?: string }
  | { type: "RECALL_APP_SAVE"; url: string; timeoutMs: number; confirmViaApi?: boolean };

export type ExtensionResponse =
  | { ok: true; tab?: chrome.tabs.Tab; closed?: boolean; alreadySaved?: boolean; cardId?: string }
  | { ok: true; tabs: ListedTab[] }
  | { ok: true; state: RunnerState }
  | { ok: true; settings: Settings }
  | { ok: true; present: boolean }
  | { ok: true; cardCount?: number }
  | { ok: true; outcome: "submitted" | "saved" | "duplicate" | "error" | "signed-out" | "unknown"; detail: string }
  | { ok: false; error: string };

export function isExtensionMessage(value: unknown): value is ExtensionMessage {
  if (!value || typeof value !== "object") return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === "string";
}
