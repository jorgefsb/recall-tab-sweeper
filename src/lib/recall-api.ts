import { sourceUrlContainsNeedle, urlsEquivalent } from "./url-normalize";
import type { RecallCard } from "./types";

export const RECALL_API_BASES = [
  "https://backend.recall.it/api/v1",
  "https://backend.getrecall.ai/api/v1",
] as const;

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

export interface RecallApiClientOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  bases?: readonly string[];
  /** Per-request deadline. Defaults to DEFAULT_FETCH_TIMEOUT_MS. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface CardsPage {
  results: RecallCard[];
  total_count?: number;
  has_more?: boolean;
  next_cursor?: string | null;
}

export class ApiKeyRejectedError extends Error {}

function headers(apiKey: string): HeadersInit {
  return {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
  };
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function abortAfter(ms: number, parent?: AbortSignal): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onParentAbort = (): void => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason);
    } else {
      parent.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

export function apiKeyLooksValid(apiKey: string): boolean {
  const trimmed = apiKey.trim();
  return trimmed.startsWith("sk_") && trimmed.length > 8;
}

export async function recallGetJson<T>(
  pathAndQuery: string,
  options: RecallApiClientOptions,
): Promise<{ data: T; base: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const bases = options.bases ?? RECALL_API_BASES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  let lastError: Error | null = null;

  for (const base of bases) {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const url = `${base}${pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`}`;
    const timeout = abortAfter(timeoutMs, options.signal);
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: headers(options.apiKey),
        signal: timeout.signal,
      });
      if (response.status === 401 || response.status === 403) {
        throw new ApiKeyRejectedError("Recall rechazó la llave de API. Crea otra en la sección API y MCP de la configuración de Recall.");
      }
      if (!response.ok) {
        lastError = new Error(`La API de Recall respondió con el código ${response.status} en ${base}.`);
        continue;
      }
      const data = (await response.json()) as T;
      return { data, base };
    } catch (error) {
      if (error instanceof ApiKeyRejectedError) throw error;
      if (isAbortError(error)) {
        lastError = new Error("La API de Recall no respondió a tiempo.");
        continue;
      }
      lastError = new Error("No se pudo obtener una respuesta válida de la API de Recall.");
    } finally {
      timeout.cancel();
    }
  }

  throw lastError ?? new Error("No se pudo conectar con la API de Recall.");
}

export async function testRecallApiKey(
  apiKey: string,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; cardCount?: number } | { ok: false; error: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, error: "Primero pega una llave de API de Recall." };
  if (!apiKeyLooksValid(trimmed)) {
    return { ok: false, error: "Las llaves de Recall empiezan con sk_. Abre la sección API y MCP en la configuración de Recall." };
  }
  try {
    const { data } = await recallGetJson<CardsPage>("/cards?limit=1", {
      apiKey: trimmed,
      fetchImpl,
    });
    if (!Array.isArray(data.results)) return { ok: false, error: "Respuesta inválida de Recall." };
    return { ok: true, cardCount: data.total_count };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function cardMatchesUrl(card: RecallCard, pageUrl: string): boolean {
  if (typeof card?.id !== "string" || !card.id.trim() || typeof card.source_url !== "string" || !card.source_url) return false;
  return urlsEquivalent(card.source_url, pageUrl);
}

export async function findCardBySourceUrl(
  pageUrl: string,
  options: RecallApiClientOptions,
  notBeforeIso?: string,
): Promise<RecallCard | null> {
  const needle = encodeURIComponent(sourceUrlContainsNeedle(pageUrl));
  const seen = new Set<string>();
  let cursor = "";
  for (let page = 0; page < 10; page++) {
    const suffix = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
    const { data } = await recallGetJson<CardsPage>(
      `/cards?source_url_contains=${needle}&limit=50${suffix}`, options,
    );
    if (!Array.isArray(data.results)) throw new Error("Respuesta inválida de Recall.");
    const match = data.results.find(card => {
      if (!cardMatchesUrl(card, pageUrl)) return false;
      if (!notBeforeIso || !card.created_at) return true;
      return Date.parse(card.created_at) >= Date.parse(notBeforeIso);
    });
    if (match) return match;
    if (!data.next_cursor || data.has_more === false || seen.has(data.next_cursor)) break;
    cursor = data.next_cursor;
    seen.add(cursor);
  }
  return null;
}

export interface PollForCardOptions extends RecallApiClientOptions {
  pageUrl: string;
  timeoutMs: number;
  intervalMs?: number;
  isCancelled?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** If set, ignore cards created before this ISO timestamp. */
  notBeforeIso?: string;
}

export async function pollForCard(options: PollForCardOptions): Promise<{
  card: RecallCard | null;
  timedOut: boolean;
  cancelled: boolean;
}> {
  const intervalMs = options.intervalMs ?? 1500;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = options.now ?? (() => Date.now());
  const deadline = now() + options.timeoutMs;

  while (now() < deadline) {
    if (options.isCancelled?.() || options.signal?.aborted) {
      return { card: null, timedOut: false, cancelled: true };
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    const cancelCtl = new AbortController();
    const deadlineTimer = setTimeout(() => cancelCtl.abort(), remaining);
    const onParentAbort = (): void => cancelCtl.abort();
    if (options.signal) {
      if (options.signal.aborted) cancelCtl.abort();
      else options.signal.addEventListener("abort", onParentAbort, { once: true });
    }
    const cancelTick = setInterval(() => {
      if (options.isCancelled?.()) cancelCtl.abort();
    }, 250);
    try {
      const card = await findCardBySourceUrl(
        options.pageUrl,
        {
          ...options,
          timeoutMs: Math.min(DEFAULT_FETCH_TIMEOUT_MS, remaining),
          signal: cancelCtl.signal,
        },
        options.notBeforeIso,
      );
      if (options.isCancelled?.() || options.signal?.aborted) return { card: null, timedOut: false, cancelled: true };
      if (now() >= deadline) break;
      if (card) return { card, timedOut: false, cancelled: false };
    } catch (error) {
      if (error instanceof ApiKeyRejectedError) throw error;
      if (options.isCancelled?.() || options.signal?.aborted) {
        return { card: null, timedOut: false, cancelled: true };
      }
    } finally {
      clearInterval(cancelTick);
      clearTimeout(deadlineTimer);
      options.signal?.removeEventListener("abort", onParentAbort);
    }
    const waitFor = Math.min(intervalMs, deadline - now());
    if (waitFor <= 0) break;
    await sleep(waitFor);
  }

  if (options.isCancelled?.()) {
    return { card: null, timedOut: false, cancelled: true };
  }
  return { card: null, timedOut: true, cancelled: false };
}
