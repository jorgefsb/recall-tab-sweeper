import { sourceUrlContainsNeedle, urlsEquivalent } from "./url-normalize";
import type { RecallCard } from "./types";

export const RECALL_API_BASES = [
  "https://backend.recall.it/api/v1",
  "https://backend.getrecall.ai/api/v1",
] as const;

export interface RecallApiClientOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  bases?: readonly string[];
}

export interface CardsPage {
  results: RecallCard[];
  total_count?: number;
  has_more?: boolean;
  next_cursor?: string | null;
}

class ApiKeyRejectedError extends Error {}

function headers(apiKey: string): HeadersInit {
  return {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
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
  let lastError: Error | null = null;

  for (const base of bases) {
    const url = `${base}${pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`}`;
    try {
      const response = await fetchImpl(url, { headers: headers(options.apiKey) });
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
      lastError = new Error("No se pudo obtener una respuesta válida de la API de Recall.");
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
    return { ok: true, cardCount: data.total_count };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function cardMatchesUrl(card: RecallCard, pageUrl: string): boolean {
  if (!card.source_url) return false;
  return urlsEquivalent(card.source_url, pageUrl);
}

export async function findCardBySourceUrl(
  pageUrl: string,
  options: RecallApiClientOptions,
  notBeforeIso?: string,
): Promise<RecallCard | null> {
  const needle = encodeURIComponent(sourceUrlContainsNeedle(pageUrl));
  const { data } = await recallGetJson<CardsPage>(
    `/cards?source_url_contains=${needle}&limit=50`,
    options,
  );
  const match = (data.results ?? []).find((card) => {
    if (!cardMatchesUrl(card, pageUrl)) return false;
    if (!notBeforeIso || !card.created_at) return true;
    const created = Date.parse(card.created_at);
    const cutoff = Date.parse(notBeforeIso);
    return Number.isNaN(created) || Number.isNaN(cutoff)
      ? card.created_at >= notBeforeIso
      : created >= cutoff;
  });
  return match ?? null;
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
    if (options.isCancelled?.()) {
      return { card: null, timedOut: false, cancelled: true };
    }
    const card = await findCardBySourceUrl(options.pageUrl, options, options.notBeforeIso);
    if (card) return { card, timedOut: false, cancelled: false };
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }

  if (options.isCancelled?.()) {
    return { card: null, timedOut: false, cancelled: true };
  }
  return { card: null, timedOut: true, cancelled: false };
}
