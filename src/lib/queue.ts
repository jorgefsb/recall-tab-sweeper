import { shouldCloseTab, statusAfterSave } from "./close-policy";
import { sleepCancellable } from "./sleep";
import type { RunnerState, SaveResult, SweepItem } from "./types";

export interface SweepDeps {
  save: (item: SweepItem) => Promise<SaveResult>;
  closeTab: (tabId: number, savedUrl: string) => Promise<void>;
  onUpdate: (state: RunnerState) => void | Promise<void>;
  isCancelled: () => boolean;
  isPaused: () => boolean;
  waitWhilePaused: () => Promise<void>;
  now: () => number;
}

export interface SweepRunOptions {
  items: SweepItem[];
  autoClose: boolean;
  pacingMs: number;
  saveTimeoutMs: number;
}

function cloneItems(items: SweepItem[]): SweepItem[] {
  return items.map((item) => ({ ...item }));
}

function emit(state: RunnerState, deps: SweepDeps): Promise<void> | void {
  return deps.onUpdate({
    ...state,
    items: cloneItems(state.items),
    lastUpdatedAt: deps.now(),
  });
}

/**
 * Sequential 1-by-1 processor. Never starts the next save until the current
 * one has settled. Failed, timed-out, and cancelled items stay open.
 */
export async function runSequentialSweep(
  options: SweepRunOptions,
  deps: SweepDeps,
): Promise<RunnerState> {
  const state: RunnerState = {
    status: "running",
    items: cloneItems(options.items).map((item) => ({
      ...item,
      status: item.status === "queued" || item.status === "saving" ? "queued" : item.status,
    })),
    currentId: null,
    startedAt: deps.now(),
    autoClose: options.autoClose,
    pacingMs: options.pacingMs,
    saveTimeoutMs: options.saveTimeoutMs,
    lastUpdatedAt: deps.now(),
  };

  await emit(state, deps);

  for (let index = 0; index < state.items.length; index += 1) {
    if (deps.isCancelled()) {
      markRemainingCancelled(state, index);
      state.status = "idle";
      state.currentId = null;
      await emit(state, deps);
      return state;
    }

    await deps.waitWhilePaused();

    if (deps.isCancelled()) {
      markRemainingCancelled(state, index);
      state.status = "idle";
      state.currentId = null;
      await emit(state, deps);
      return state;
    }

    const item = state.items[index];
    if (item.status !== "queued") continue;

    item.status = "saving";
    state.currentId = item.id;
    state.status = deps.isPaused() ? "paused" : "running";
    await emit(state, deps);

    let result: SaveResult;
    try {
      result = await deps.save(item);
    } catch {
      result = {
        confirmed: false,
        timedOut: false,
        cancelled: deps.isCancelled(),
        failed: true,
        alreadySaved: false,
        error: "No se pudo completar la operación. Vuelve a intentarlo.",
      };
    }

    if (deps.isCancelled() && !result.confirmed) {
      result = { ...result, cancelled: true, confirmed: false };
    } else if (deps.isCancelled()) {
      result = { ...result, cancelled: true };
    }

    const close = shouldCloseTab({
      saveConfirmed: result.confirmed,
      autoClose: options.autoClose,
      cancelled: result.cancelled || deps.isCancelled(),
      timedOut: result.timedOut,
      failed: result.failed || !result.confirmed,
    });

    let closed = false;
    if (close) {
      try {
        await deps.closeTab(item.tabId, result.savedUrl ?? item.url);
        closed = true;
      } catch (error) {
        result = {
          ...result,
          error:
            error instanceof Error
              ? error.message
              : "Se guardó en Recall, pero no se pudo cerrar la pestaña.",
        };
      }
    }

    item.status = statusAfterSave(result, options.autoClose, closed);
    item.error = result.error;
    item.cardId = result.cardId;
    item.alreadySaved = result.alreadySaved;
    state.currentId = null;
    await emit(state, deps);

    const hasMoreQueued = state.items.slice(index + 1).some((next) => next.status === "queued");
    if (hasMoreQueued && options.pacingMs > 0 && !deps.isCancelled()) {
      const wait = await sleepCancellable(options.pacingMs, () => deps.isCancelled());
      if (wait === "cancelled") {
        markRemainingCancelled(state, index + 1);
        state.status = "idle";
        await emit(state, deps);
        return state;
      }
    }
  }

  state.status = "idle";
  state.currentId = null;
  await emit(state, deps);
  return state;
}

function markRemainingCancelled(state: RunnerState, fromIndex: number): void {
  for (let i = fromIndex; i < state.items.length; i += 1) {
    if (state.items[i].status === "queued" || state.items[i].status === "saving") {
      state.items[i].status = "cancelled-kept";
      state.items[i].error = "Se canceló el guardado. La pestaña sigue abierta.";
    }
  }
}

export function failedItems(items: SweepItem[]): SweepItem[] {
  return items.filter((item) => item.status === "failed-kept");
}

export function retryableItems(items: SweepItem[]): SweepItem[] {
  return failedItems(items).map((item) => ({
    ...item,
    status: "queued",
    error: undefined,
    cardId: undefined,
  }));
}

export function countByStatus(items: SweepItem[]): Record<SweepItem["status"], number> {
  const counts: Record<SweepItem["status"], number> = {
    queued: 0,
    saving: 0,
    "saved-closed": 0,
    "saved-kept": 0,
    "failed-kept": 0,
    "cancelled-kept": 0,
  };
  for (const item of items) {
    counts[item.status] += 1;
  }
  return counts;
}
