export const BLOCKED_URL_PREFIXES = [
  "chrome://",
  "edge://",
  "about:",
  "chrome-extension://",
  "moz-extension://",
  "safari-web-extension://",
  "devtools://",
  "view-source:",
  "chrome-search://",
  "chrome-untrusted://",
  "edge-extension://",
  "brave://",
  "opera://",
  "vivaldi://",
] as const;

export const BLOCKED_HOSTS = new Set([
  "app.getrecall.ai",
  "app.recall.it",
]);

export interface TabLike {
  id?: number;
  url?: string;
  title?: string;
  pinned?: boolean;
  windowId?: number;
  favIconUrl?: string;
}

export interface FilterOptions {
  skipPinned: boolean;
}

export type SkipReason =
  | "missing-url"
  | "internal"
  | "recall-app"
  | "pinned"
  | "unsupported-scheme";

export function isInternalUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return BLOCKED_URL_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function isRecallAppUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return BLOCKED_HOSTS.has(host);
  } catch {
    return url.toLowerCase().includes("app.getrecall.ai") || url.toLowerCase().includes("app.recall.it");
  }
}

export function isHttpUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export function skipReasonForUrl(url: string | undefined): SkipReason | null {
  if (!url || url.trim() === "") return "missing-url";
  if (isInternalUrl(url)) return "internal";
  if (isRecallAppUrl(url)) return "recall-app";
  if (!isHttpUrl(url)) return "unsupported-scheme";
  return null;
}

export function isSavableUrl(url: string | undefined): boolean {
  return skipReasonForUrl(url) === null;
}

export function isSavableTab(tab: TabLike, options: FilterOptions): boolean {
  const urlReason = skipReasonForUrl(tab.url);
  if (urlReason) return false;
  if (options.skipPinned && tab.pinned) return false;
  return true;
}

export function describeSkipReason(reason: SkipReason): string {
  switch (reason) {
    case "missing-url":
      return "Sin dirección";
    case "internal":
      return "Página interna del navegador";
    case "recall-app":
      return "Página de Recall (no se guarda)";
    case "pinned":
      return "Fijada";
    case "unsupported-scheme":
      return "Dirección no compatible";
    default: {
      const _never: never = reason;
      return _never;
    }
  }
}

export function classifyTab(
  tab: TabLike,
  options: FilterOptions,
): { savable: boolean; skipReason?: SkipReason } {
  const urlReason = skipReasonForUrl(tab.url);
  if (urlReason) return { savable: false, skipReason: urlReason };
  if (options.skipPinned && tab.pinned) {
    return { savable: false, skipReason: "pinned" };
  }
  return { savable: true };
}
