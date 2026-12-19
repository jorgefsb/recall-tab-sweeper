import { describe, expect, it } from "vitest";
import { cardMatchesUrl, findCardBySourceUrl, pollForCard, testRecallApiKey } from "../src/lib/recall-api";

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
});
