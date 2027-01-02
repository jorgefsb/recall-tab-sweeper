import { describe, expect, it } from "vitest";
import {
  cardMatchesUrl,
  findCardBySourceUrl,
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

  it.each([
    ["ignores old cards until timeout", "2026-01-01T09:59:59Z", false],
    ["confirms a new card on the next poll", "2026-01-01T10:00:01Z", true],
    ["accepts an equivalent UTC offset", "2026-01-01T10:00:00+00:00", true],
    ["rejects a later local time before the cutoff", "2026-01-01T11:00:00+02:00", false],
    ["rejects invalid timestamps", "0000-invalid", false],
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

it("follows a cursor and requires an equivalent source and real card ID", async () => {
  const pageUrl = "https://example.test/story/?id=4&utm_source=feed#article";
  const queries: string[] = [];
  const match = await findCardBySourceUrl(pageUrl, {
    apiKey: "fixture",
    fetchImpl: async endpoint => {
      const query = new URL(String(endpoint)).searchParams;
      expect(query.get("source_url_contains")).toBe("example.test/story");
      queries.push(query.get("cursor") ?? "");
      return queries.length === 1 ? jsonResponse({
        results: [
          { id: "wrong", source_url: "https://example.test/story?id=5#article" },
          { id: "route", source_url: "https://example.test/story?id=4#other" },
          { source_url: pageUrl },
        ], next_cursor: "a+b",
      }) : jsonResponse({ results: [{ id: "yes", source_url: "https://example.test/story?id=4#article" }] });
    },
  });
  expect(queries).toEqual(["", "a+b"]);
  expect(match?.id).toBe("yes");
});

it("finds short YouTube links by video ID and stops on a repeated cursor", async () => {
  for (const found of [true, false]) {
    let calls = 0;
    const result = await findCardBySourceUrl("https://www.youtube.com/watch?v=abcdefghijk", {
      apiKey: "fixture",
      fetchImpl: async endpoint => {
        expect(new URL(String(endpoint)).searchParams.get("source_url_contains")).toBe("abcdefghijk");
        calls++;
        return jsonResponse({ next_cursor: "loop", results: [
          { id: "one", source_url: "https://youtu.be/" + (found ? "abcdefghijk" : "abcdefghijz") },
        ] });
      },
    });
    expect(Boolean(result)).toBe(found);
    expect(calls).toBe(found ? 1 : 2);
  }
});
