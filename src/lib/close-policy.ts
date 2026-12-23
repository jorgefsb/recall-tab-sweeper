import type { CloseDecisionInput, SaveResult, SweepItemStatus } from "./types";
import { urlsEquivalent } from "./url-normalize";

/**
 * Hard safety invariant: a tab is closed only after Recall confirmed the save
 * and the user asked for auto-close. Failed, timed-out, and cancelled tabs
 * are never closed.
 */
export function shouldCloseTab(input: CloseDecisionInput): boolean {
  if (!input.autoClose) return false;
  if (!input.saveConfirmed) return false;
  if (input.cancelled) return false;
  if (input.timedOut) return false;
  if (input.failed) return false;
  return true;
}

export function statusAfterSave(
  result: SaveResult,
  autoClose: boolean,
  closed: boolean,
): SweepItemStatus {
  if (result.cancelled && !result.confirmed) return "cancelled-kept";
  if (!result.confirmed || result.failed || result.timedOut) return "failed-kept";
  if (closed && autoClose) return "saved-closed";
  return "saved-kept";
}

export function tabUrlStillMatchesSaved(
  currentUrl: string | undefined,
  pendingUrl: string | undefined,
  savedUrl: string,
): boolean {
  const live = pendingUrl || currentUrl;
  if (!live) return false;
  return urlsEquivalent(live, savedUrl);
}

export function canCloseFromStatus(status: SweepItemStatus): boolean {
  switch (status) {
    case "saved-closed":
    case "saved-kept":
      return true;
    case "queued":
    case "saving":
    case "failed-kept":
    case "cancelled-kept":
      return false;
    default: {
      const _never: never = status;
      return _never;
    }
  }
}
