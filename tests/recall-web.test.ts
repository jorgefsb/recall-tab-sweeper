import { describe, expect, it } from "vitest";
import {
  findAddButton,
  findSaveButton,
  findUrlField,
  interpretOutcome,
  isSignedOut,
  runAddContentFlow,
  textAdded,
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

  it("does not treat the Add opener as the save button", () => {
    document.body.innerHTML = `
      <button>Add</button>
      <div role="dialog">
        <input placeholder="Paste a URL" />
        <button>Save to Recall</button>
      </div>
    `;
    const add = findAddButton(document);
    const save = findSaveButton(document, add);
    expect(save?.textContent?.trim()).toBe("Save to Recall");
    expect(save).not.toBe(add);
  });

  it("ignores leftover confirmation copy when computing new UI text", () => {
    const before = "Library\nSaved to Recall\nAdd";
    const after = "Library\nSaved to Recall\nAdd";
    expect(textAdded(before, after)).toBe("");
    expect(interpretOutcome(textAdded(before, after))).toBe("unknown");
    expect(interpretOutcome(textAdded(before, `${after}\nPage saved`))).toBe("saved");
  });

  it("does not confirm a later URL from a stale Saved to Recall toast", async () => {
    document.body.innerHTML = `
      <button>Add</button>
      <div role="dialog">
        <input placeholder="Paste a URL" />
        <button>Save to Recall</button>
      </div>
      <div>Saved to Recall</div>
    `;
    let t = 0;
    const result = await runAddContentFlow(
      document,
      "https://app.getrecall.ai/home",
      "https://example.com/new-page",
      {
        timeoutMs: 50,
        now: () => t,
        sleep: async (ms) => {
          t += ms;
        },
      },
    );
    expect(result.outcome).toBe("unknown");
  });

  it("confirms only when new UI copy appears after the save click", async () => {
    document.body.innerHTML = `
      <button>Add</button>
      <div role="dialog">
        <input placeholder="Paste a URL" />
        <button id="save">Save to Recall</button>
      </div>
    `;
    document.getElementById("save")?.addEventListener("click", () => {
      const toast = document.createElement("div");
      toast.textContent = "Page saved";
      document.body.append(toast);
    });
    const result = await runAddContentFlow(
      document,
      "https://app.getrecall.ai/home",
      "https://example.com/new-page",
      { timeoutMs: 5_000 },
    );
    expect(result.outcome).toBe("saved");
  });
});
