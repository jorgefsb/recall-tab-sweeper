import { describe, expect, it } from "vitest";
import {
  cardMatchesUrl,
  findCardBySourceUrl,
  LookupTimedOutError,
  pollForCard,
  recallGetJson,
  testRecallApiKey,
} from "../src/lib/recall-api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Recall API verification", () => {
  it("matches cards by canonical source URL", () => {
    expect(
      cardMatchesUrl(
        { id: "card_1", source_url: "https://example.com/a/" },
        "https://example.com/a?utm_source=x",
      ),
    ).toBe(true);
  });

  it("aborts a hung fetch instead of waiting forever", async () => {
    const fetchImpl: typeof fetch = async (_url, init) => {
      await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
      throw new Error("unreachable");
    };
    await expect(
      recallGetJson("/cards?limit=1", {
        apiKey: "sk_testkey_value",
        fetchImpl,
        timeoutMs: 20,
        bases: ["https://example.test/api/v1"],
      }),
    ).rejects.toThrow(/no respondió a tiempo/);
  });

  it("rejects keys that are not Recall API keys", async () => {
    const result = await testRecallApiKey("not-a-key");
    expect(result.ok).toBe(false);
  });

  it("polls until the card appears and times out otherwise", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      const results = calls >= 2 ? [{ id: "card_9", source_url: "https://example.com/post" }] : [];
      return jsonResponse({ results, total_count: results.length });
    };

    const found = await pollForCard({
      apiKey: "sk_testkey_value",
      pageUrl: "https://example.com/post",
      timeoutMs: 1000,
      intervalMs: 1,
      fetchImpl,
      sleep: async () => undefined,
      now: (() => {
        let t = 0;
        return () => {
          t += 10;
          return t;
        };
      })(),
    });
    expect(found.card?.id).toBe("card_9");
    expect(found.timedOut).toBe(false);

    const missing = await findCardBySourceUrl("https://nope.example/z", {
      apiKey: "sk_testkey_value",
      fetchImpl: async () => jsonResponse({ results: [] }),
    });
    expect(missing).toBeNull();
  });

  it("pages past the first 50 cards until the matching URL appears", async () => {
    const requested: string[] = [];
    const firstPage = Array.from({ length: 50 }, (_, index) => ({
      id: `other_${index}`,
      source_url: `https://example.com/other-${index}`,
    }));
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.includes("cursor=page-2")) {
        return jsonResponse({
          results: [{ id: "card_hash", source_url: "https://example.com/doc#b" }],
          has_more: false,
          next_cursor: null,
        });
      }
      return jsonResponse({
        results: firstPage,
        has_more: true,
        next_cursor: "page-2",
      });
    };

    const found = await findCardBySourceUrl("https://example.com/doc#b", {
      apiKey: "sk_testkey_value",
      fetchImpl,
      bases: ["https://example.test/api/v1"],
    });
    expect(found?.id).toBe("card_hash");
    expect(requested).toHaveLength(2);
    expect(requested[1]).toContain("cursor=page-2");

    const otherHash = await findCardBySourceUrl("https://example.com/doc#a", {
      apiKey: "sk_testkey_value",
      fetchImpl,
      bases: ["https://example.test/api/v1"],
    });
    expect(otherHash).toBeNull();
  });

  it("does not confirm a paginated lookup after the save deadline", async () => {
    let time = 0;
    let calls = 0;
    const fetchImpl: typeof fetch = async (input) => {
      calls += 1;
      time += 8;
      const url = String(input);
      if (url.includes("cursor=page-3")) {
        return jsonResponse({
          results: [{ id: "late_card", source_url: "https://example.com/late" }],
          has_more: false,
          next_cursor: null,
        });
      }
      if (url.includes("cursor=page-2")) {
        return jsonResponse({
          results: [{ id: "other_2", source_url: "https://example.com/other-2" }],
          has_more: true,
          next_cursor: "page-3",
        });
      }
      return jsonResponse({
        results: [{ id: "other_1", source_url: "https://example.com/other-1" }],
        has_more: true,
        next_cursor: "page-2",
      });
    };

    await expect(
      findCardBySourceUrl("https://example.com/late", {
        apiKey: "sk_testkey_value",
        fetchImpl,
        bases: ["https://example.test/api/v1"],
        timeoutMs: 10,
        deadlineMs: 10,
        now: () => time,
      }),
    ).rejects.toBeInstanceOf(LookupTimedOutError);

    time = 0;
    calls = 0;
    const polled = await pollForCard({
      apiKey: "sk_testkey_value",
      pageUrl: "https://example.com/late",
      timeoutMs: 10,
      intervalMs: 1,
      fetchImpl,
      bases: ["https://example.test/api/v1"],
      sleep: async () => undefined,
      now: () => time,
    });
    expect(polled.card).toBeNull();
    expect(polled.timedOut).toBe(true);
    expect(calls).toBeLessThan(3);
  });

  it.each([
    ["ignores old cards until timeout", "2026-01-01T09:59:59Z", false],
    ["confirms a new card on the next poll", "2026-01-01T10:00:01Z", true],
    ["accepts an equivalent UTC offset", "2026-01-01T10:00:00+00:00", true],
    ["rejects a later local time before the cutoff", "2026-01-01T11:00:00+02:00", false],
    ["falls back to string comparison", "0000-invalid", false],
  ] as const)("%s", async (_, created_at, expected) => {
    const pageUrl = "https://example.com/post";
    const old = { id: "old", source_url: pageUrl, created_at: "2025-12-31T23:00:00Z" };
    const candidate = { id: "candidate", source_url: pageUrl, created_at };
    let time = 0;
    let calls = 0;
    const result = await pollForCard({
      pageUrl,
      apiKey: "sk_testkey_value",
      notBeforeIso: "2026-01-01T10:00:00Z",
      timeoutMs: 300,
      intervalMs: 100,
      now: () => time,
      sleep: async (ms) => { time += ms; },
      fetchImpl: async () => jsonResponse({ results: ++calls === 1 ? [old] : [old, candidate] }),
    });
    expect(calls).toBe(expected ? 2 : 3);
    expect(result).toEqual({ card: expected ? candidate : null, timedOut: !expected, cancelled: false });
  });
});
