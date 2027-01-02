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
      <div role="dialog" aria-label="Add Content">
        <input placeholder="Paste a URL" />
        <button>Save to Recall</button>
      </div>
    `;
    expect(findAddButton(document)?.textContent).toBe("Add");
    expect((findUrlField(document) as HTMLInputElement).placeholder).toMatch(/url/i);
  });

  it("does not choose the library search when Add Content is open", async () => {
    document.body.innerHTML = `
      <input id="library-search" placeholder="Search your content" />
      <button id="add">Add</button>
    `;
    const search = document.getElementById("library-search") as HTMLInputElement;
    document.getElementById("add")?.addEventListener("click", () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-label", "Add Content");
      dialog.innerHTML = `
        <input id="add-url" placeholder="Paste a URL" />
        <button id="save">Save to Recall</button>
      `;
      document.body.append(dialog);
      dialog.querySelector("#save")?.addEventListener("click", () => {
        const toast = document.createElement("div");
        toast.textContent = "Page saved";
        document.body.append(toast);
      });
    });

    expect(findUrlField(document)).toBeNull();

    const result = await runAddContentFlow(
      document,
      "https://app.getrecall.ai/home",
      "https://example.com/from-dialog",
      { timeoutMs: 5_000 },
    );
    expect(result.outcome).toBe("saved");
    expect(search.value).toBe("");
    expect((document.getElementById("add-url") as HTMLInputElement).value).toBe(
      "https://example.com/from-dialog",
    );
  });

  it("recognizes Spanish Add, save, and success copy", async () => {
    document.body.innerHTML = `
      <input placeholder="Buscar en tu biblioteca" />
      <button id="add">Agregar contenido</button>
    `;
    document.getElementById("add")?.addEventListener("click", () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-label", "Agregar contenido");
      dialog.innerHTML = `
        <input id="add-url" placeholder="Pega una dirección" />
        <button id="save">Guardar en Recall</button>
      `;
      document.body.append(dialog);
      dialog.querySelector("#save")?.addEventListener("click", () => {
        const toast = document.createElement("div");
        toast.textContent = "Guardado en Recall";
        document.body.append(toast);
      });
    });

    expect(findAddButton(document)?.textContent).toBe("Agregar contenido");
    const result = await runAddContentFlow(
      document,
      "https://app.recall.it/home",
      "https://example.com/es",
      { timeoutMs: 5_000 },
    );
    expect(result.outcome).toBe("saved");
    expect((document.querySelector('input[placeholder="Buscar en tu biblioteca"]') as HTMLInputElement).value).toBe("");
  });

  it("treats Spanish library copy as a duplicate, not a new save", () => {
    expect(interpretOutcome("Guardado en Recall")).toBe("saved");
    expect(interpretOutcome("Ya está en tu biblioteca")).toBe("duplicate");
  });

  it("treats negated Spanish save copy as failure, not saved", () => {
    expect(interpretOutcome("No se guardó la página. Inténtalo de nuevo.")).toBe("error");
    expect(interpretOutcome("La página no se guardó correctamente.")).toBe("error");
    expect(interpretOutcome("Se guardó la página.")).toBe("saved");
  });

  it("does not confirm a save when Recall says the page was not saved", async () => {
    document.body.innerHTML = `
      <button>Add</button>
      <div role="dialog" aria-label="Add Content">
        <input placeholder="Paste a URL" />
        <button id="save">Save to Recall</button>
      </div>
    `;
    document.getElementById("save")?.addEventListener("click", () => {
      const toast = document.createElement("div");
      toast.textContent = "No se guardó la página. Inténtalo de nuevo.";
      document.body.append(toast);
    });
    const result = await runAddContentFlow(
      document,
      "https://app.getrecall.ai/home",
      "https://example.com/unsaved",
      { timeoutMs: 5_000 },
    );
    expect(result.outcome).toBe("error");
  });

  it("keeps waiting for the URL field after the Add Content shell appears", async () => {
    document.body.innerHTML = `
      <input id="library-search" placeholder="Search your content" />
      <button id="add">Add</button>
    `;
    document.getElementById("add")?.addEventListener("click", () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-label", "Add Content");
      document.body.append(dialog);
      window.setTimeout(() => {
        dialog.innerHTML = `
          <input id="add-url" placeholder="Paste a URL" />
          <button id="save">Save to Recall</button>
        `;
        dialog.querySelector("#save")?.addEventListener("click", () => {
          const toast = document.createElement("div");
          toast.textContent = "Page saved";
          document.body.append(toast);
        });
      }, 250);
    });

    const result = await runAddContentFlow(
      document,
      "https://app.getrecall.ai/home",
      "https://example.com/late-field",
      { timeoutMs: 5_000 },
    );
    expect(result.outcome).toBe("saved");
    expect((document.getElementById("library-search") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("add-url") as HTMLInputElement).value).toBe(
      "https://example.com/late-field",
    );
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
