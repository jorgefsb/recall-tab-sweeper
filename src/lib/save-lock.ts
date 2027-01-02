export type SaveLockKind = "single" | "sweep";

export interface SaveLockState {
  kind: SaveLockKind | null;
}

export function createSaveLock(): {
  tryAcquire: (kind: SaveLockKind) => boolean;
  release: (kind: SaveLockKind) => void;
  current: () => SaveLockKind | null;
} {
  let kind: SaveLockKind | null = null;
  return {
    tryAcquire(next) {
      if (kind) return false;
      kind = next;
      return true;
    },
    release(held) {
      if (kind === held) kind = null;
    },
    current() {
      return kind;
    },
  };
}

export function saveLockBusyMessage(kind: SaveLockKind | null): string {
  if (kind === "sweep") {
    return "Ya hay una limpieza en curso. Primero ponla en pausa o cancélala.";
  }
  if (kind === "single") {
    return "Ya hay un guardado en curso. Espera a que termine.";
  }
  return "Ya hay un guardado en curso. Espera a que termine.";
}
