import { describe, expect, it } from "vitest";
import {
  canonicalizeUrl,
  sourceUrlContainsNeedle,
  urlsEquivalent,
} from "../src/lib/url-normalize";

describe("url normalize", () => {
  it("treats youtube host variants as the same video", () => {
    expect(
      urlsEquivalent("https://youtu.be/dQw4w9wgGcQ", "https://www.youtube.com/watch?v=dQw4w9wgGcQ&t=12"),
    ).toBe(true);
    expect(sourceUrlContainsNeedle("https://youtu.be/dQw4w9wgGcQ")).toBe("watch?v=dQw4w9wgGcQ");
  });

  it("strips tracking params and trailing slashes", () => {
    expect(canonicalizeUrl("https://Example.com/a/?utm_source=x")).toBe("https://example.com/a");
  });

  it("does not treat URLs that differ only by hash as the same card", () => {
    expect(urlsEquivalent("https://example.com/doc#a", "https://example.com/doc#b")).toBe(false);
    expect(urlsEquivalent("https://example.com/doc#a", "https://example.com/doc#a")).toBe(true);
    expect(canonicalizeUrl("https://example.com/doc#section")).toBe("https://example.com/doc#section");
  });
});
