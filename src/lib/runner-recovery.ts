import type { RunnerState, SweepItem } from "./types";

const INTERRUPTED =
  "La limpieza se interrumpió porque el navegador detuvo la extensión. La pestaña sigue abierta.";

function interruptItem(item: SweepItem): SweepItem {
  if (item.status !== "queued" && item.status !== "saving") return item;
  return {
    ...item,
    status: "failed-kept",
    error: INTERRUPTED,
  };
}

/**
 * A persisted "running" or "paused" sweep is stale when this worker is not
 * actually running one. Mark unfinished tabs failed and return the UI to idle.
 * Confirmed saves stay as they were. Nothing is closed here.
 */
export function interruptStaleRunner(
  state: RunnerState,
  workerSweepActive: boolean,
): RunnerState | null {
  if (workerSweepActive) return null;
  if (state.status !== "running" && state.status !== "paused" && state.status !== "cancelling") {
    return null;
  }
  return {
    ...state,
    status: "idle",
    currentId: null,
    items: state.items.map(interruptItem),
    lastUpdatedAt: Date.now(),
  };
}
