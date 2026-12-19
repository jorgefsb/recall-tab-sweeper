import { describe, expect, it } from "vitest";
import {
  findAddButton,
  findUrlField,
  interpretOutcome,
  isSignedOut,
} from "../src/lib/recall-web";

describe("Recall web-app helpers", () => {
  it("reads signed-out URLs", () => {
    expect(isSignedOut(document, "https://app.getrecall.ai/login")).toBe(true);
    expect(isSignedOut(document, "https://app.recall.it/home")).toBe(false);
  });

  it("never treats unknown UI copy as a successful save", () => {
    expect(interpretOutcome("Loading…")).toBe("unknown");
    expect(interpretOutcome("Saved to Recall")).toBe("saved");
    expect(interpretOutcome("Already in your library. Open card")).toBe("duplicate");
    expect(interpretOutcome("Couldn't add this URL")).toBe("error");
  });

  it("finds Add and URL controls in a mock Add Content dialog", () => {
    document.body.innerHTML = `
      <button>Add</button>
      <input placeholder="Paste a URL" />
      <button>Save to Recall</button>
    `;
    expect(findAddButton(document)?.textContent).toBe("Add");
    expect((findUrlField(document) as HTMLInputElement).placeholder).toMatch(/url/i);
  });
});
