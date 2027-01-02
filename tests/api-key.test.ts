import { describe, expect, it } from "vitest";
import { API_KEY_PREFIX_ERROR, apiKeyLooksValid, apiKeySaveRejection } from "../src/lib/recall-api";

describe("Recall API key save rule", () => {
  it("lets an empty value clear the stored key", () => {
    expect(apiKeySaveRejection("")).toBeNull();
    expect(apiKeySaveRejection("   ")).toBeNull();
  });

  it("rejects a value that does not start with sk_, the same way Probar llave does", () => {
    expect(apiKeyLooksValid("not-a-key")).toBe(false);
    expect(apiKeySaveRejection("not-a-key")).toBe(API_KEY_PREFIX_ERROR);
    expect(apiKeySaveRejection("sk_short")).toBe(API_KEY_PREFIX_ERROR);
  });

  it("accepts a Recall-shaped key", () => {
    expect(apiKeySaveRejection("  sk_testkey_value  ")).toBeNull();
  });
});
