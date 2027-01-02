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
      <input placeholder="Search content">
      <input type="url">
      <div role="dialog">
        <input type="search" role="textbox" placeholder="Paste URL">
        <input role="searchbox" placeholder="URL">
        <input aria-label="Buscar links">
        <input placeholder="Search content">
        <input id="target" placeholder="Paste a URL">
      </div>
    `;
    expect(findAddButton(document)?.textContent).toBe("Add");
    expect(findUrlField(document)).toBe(document.getElementById("target"));
  });

  it("returns null for library search alone or an unrelated dialog field", () => {
    document.body.innerHTML = '<input placeholder="Search content">';
    expect(findUrlField(document)).toBeNull();
    document.body.insertAdjacentHTML("beforeend", '<div role="dialog"><input></div>');
    expect(findUrlField(document)).toBeNull();
  });

  it.each([
    '<div aria-modal="true"><input type="url"><button>Save</button></div>',
    '<section><input type="url"><button>Save</button></section>',
    '<div><button>Add</button><input placeholder="Buscar contenido"><input type="url"><button>Save</button></div>',
  ])("handles delayed UI after Add: %s", async (markup) => {
    document.body.innerHTML = '<button>Add Content</button><input placeholder="Search content">';
    let clicked = false;
    document.querySelector("button")!.onclick = () => { clicked = true; };
    let t = 0;
    const result = await runAddContentFlow(document, "https://app.recall.it", "https://example.com", {
      timeoutMs: 400,
      now: () => t,
      sleep: async ms => {
        t += ms;
        if (clicked && t === 200) document.body.insertAdjacentHTML("beforeend", markup);
      },
    });
    expect(result.outcome).toBe("unknown");
    const rejected = markup.includes("Buscar");
    expect(document.querySelector<HTMLInputElement>('input[type="url"]')!.value)
      .toBe(rejected ? "" : "https://example.com");
    for (const input of document.querySelectorAll<HTMLInputElement>("input[placeholder]")) {
      expect(input.value).toBe("");
    }
    if (rejected) expect(result.detail).toContain("No se escribió nada");
  });

  it("ignores a remounted library while waiting for the real dialog", async () => {
    document.body.innerHTML = '<button>Add</button><input type="search">';
    document.querySelector("button")!.onclick = () => {
      document.body.innerHTML = `
        <main><input placeholder="Search content">
          <div><input type="url" id="library"><button>Save</button></div>
        </main>`;
    };
    let t = 0;
    await runAddContentFlow(document, "https://app.recall.it", "https://example.com", {
      timeoutMs: 400,
      now: () => t,
      sleep: async ms => {
        t += ms;
        if (t === 200) document.body.insertAdjacentHTML("beforeend",
          '<div role="dialog"><input id="real" type="url"><button>Save</button></div>');
      },
    });
    expect(document.querySelector<HTMLInputElement>("#library")!.value).toBe("");
    expect(document.querySelector<HTMLInputElement>("#real")!.value).toBe("https://example.com");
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
      <div role="dialog" hidden>
        <input placeholder="Paste a URL" />
        <button>Save to Recall</button>
      </div>
      <div>Saved to Recall</div>
    `;
    document.querySelector("button")!.onclick = () => {
      document.querySelector<HTMLElement>('[role="dialog"]')!.hidden = false;
    };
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
      <div role="dialog" hidden>
        <input placeholder="Paste a URL" />
        <button id="save">Save to Recall</button>
      </div>
    `;
    document.querySelector("button")!.onclick = () => {
      document.querySelector<HTMLElement>('[role="dialog"]')!.hidden = false;
    };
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

it("handles a disconnected Add opener without touching Search your knowledge", async () => {
  document.body.innerHTML = "<button>Add</button>";
  document.querySelector("button")!.onclick = () => {
    document.body.innerHTML = `<main><input placeholder="Search your knowledge"></main>
      <section><h2>Add Content</h2><textarea placeholder="Paste up to 10 links: YouTube videos, articles, podcasts, and more"></textarea>
      <button disabled>Create</button></section>`;
    document.querySelector("textarea")!.oninput = () => { document.querySelector("button")!.disabled = false; };
  };
  const result = await runAddContentFlow(document, "https://app.recall.it/", "https://example.test/", {
    timeoutMs: 500, confirmViaApi: true,
  });
  expect(result.outcome).toBe("submitted");
  expect(document.querySelector("textarea")!.value).toBe("https://example.test/");
  expect(document.querySelector("input")!.value).toBe("");
});

it("distinguishes benign no errors copy from negation and library prose", () => {
  expect(interpretOutcome("Page saved. No errors.")).toBe("saved");
  expect(interpretOutcome("No card created")).toBe("error");
  expect(interpretOutcome("How to remove a duplicate")).toBe("unknown");
  expect(interpretOutcome("Page saved?")).toBe("unknown");
});
