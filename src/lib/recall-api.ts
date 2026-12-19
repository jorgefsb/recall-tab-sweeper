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
        throw new Error("Recall API key was rejected. Create a new key in Settings → API & MCP.");
      }
      if (!response.ok) {
        lastError = new Error(`Recall API ${response.status} from ${base}`);
        continue;
      }
      const data = (await response.json()) as T;
      return { data, base };
    } catch (error) {
      if (error instanceof Error && error.message.includes("rejected")) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw lastError ?? new Error("Recall API is unreachable.");
}

export async function testRecallApiKey(
  apiKey: string,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; cardCount?: number } | { ok: false; error: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) return { ok: false, error: "Paste a Recall API key first." };
  if (!apiKeyLooksValid(trimmed)) {
    return { ok: false, error: "Keys from Recall start with sk_. Open Settings → API & MCP in the Recall web app." };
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
): Promise<RecallCard | null> {
  const needle = encodeURIComponent(sourceUrlContainsNeedle(pageUrl));
  const { data } = await recallGetJson<CardsPage>(
    `/cards?source_url_contains=${needle}&limit=50`,
    options,
  );
  const match = (data.results ?? []).find((card) => cardMatchesUrl(card, pageUrl));
  return match ?? null;
}

export interface PollForCardOptions extends RecallApiClientOptions {
  pageUrl: string;
  timeoutMs: number;
  intervalMs?: number;
  isCancelled?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** If set, ignore cards created before this ISO timestamp (minus a small skew). */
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
    const card = await findCardBySourceUrl(options.pageUrl, options);
    if (card) {
      if (!options.notBeforeIso || !card.created_at || card.created_at >= options.notBeforeIso) {
        return { card, timedOut: false, cancelled: false };
      }
      return { card, timedOut: false, cancelled: false };
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }

  if (options.isCancelled?.()) {
    return { card: null, timedOut: false, cancelled: true };
  }
  return { card: null, timedOut: true, cancelled: false };
}
