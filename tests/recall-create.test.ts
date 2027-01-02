import { afterEach, expect, it, vi } from "vitest";
import { runAddContentFlow, interpretOutcome } from "../src/lib/recall-web";
import { saveUrlThroughRecall } from "../src/background/save-tab";

vi.mock("../src/background/storage", () => ({
  loadSettings: async () => ({ saveTimeoutMs: 5000 }),
  loadApiKey: async () => "fixture",
}));

const url = "https://example.com/article";
const app = "https://app.recall.it/";
function fixture(attrs: string, field: string, opener: string) {
  document.body.innerHTML = `
    <input placeholder="Search your knowledge"><kbd>Ctrl+/</kbd>
    <button>Create</button><button id="add" ${opener}</button>`;
  const clicks: string[] = [];
  document.body.onclick = e => { clicks.push((e.target as HTMLElement).id); };
  document.getElementById("add")!.onclick = () => {
    document.body.insertAdjacentHTML("beforeend", `
      <div ${attrs}>
        <header><h2>Add Content</h2><kbd>ESC</kbd><button aria-label="Close">X</button></header>
        <button>Note</button><button>Wiki</button><button>Bulk import</button>
        <div>Drop files here</div>
        ${field ? `<${field} id="link" placeholder="Paste up to 10 links: YouTube videos, articles, podcasts, and more"></${field}>` : ""}
        <button disabled id="create">Create</button>
      </div>`);
  };
  return clicks;
}

afterEach(() => {
  document.body.onclick = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  ['role="dialog"', "input", ">Add"],
  ['aria-modal="true"', "textarea", ">Add<kbd>Ctrl+K</kbd>"],
  ["", "textarea", 'aria-label="Add Ctrl+K">+'],
])("waits for Create inside Add Content %s", async (attrs, field, opener) => {
  const clicks = fixture(attrs, field, opener);
  let t = 0;
  const result = await runAddContentFlow(document, app, url, {
    timeoutMs: 800, confirmViaApi: true, now: () => t,
    sleep: async ms => {
      t += ms;
      expect(document.querySelector<HTMLInputElement>("#link")?.value).toBe(url);
      document.querySelector<HTMLButtonElement>("#create")!.disabled = false;
    },
  });
  expect(t).toBe(200);
  expect(result.outcome).toBe("submitted");
  expect(clicks).toEqual(["add", "create"]);
  expect(document.querySelector("input")!.value).toBe("");
});

it.each(["", "input"])("fails safely with missing field or disabled Create (%s)", async field => {
  const clicks = fixture("", field, ">Add");
  let t = 0;
  const enter = vi.fn();
  document.body.onkeydown = enter;
  const result = await runAddContentFlow(document, app, url, {
    timeoutMs: 400, confirmViaApi: true, now: () => t, sleep: async ms => { t += ms; },
  });
  document.body.onkeydown = null;
  expect(enter).not.toHaveBeenCalled();
  expect(clicks).toEqual(["add"]);
  expect(result.detail).toContain(field ? "habilitado" : "No se escribió nada");
  expect(document.querySelector("input")!.value).toBe("");
});

it.each(["Not saved to Recall", "No card created", "Not already saved", "Unsuccessfully added to your library"])(
  "rejects %s", text => expect(interpretOutcome(text)).toBe("error"),
);

it.each([true, false])("uses GET /cards without a toast (match %s)", async match => {
  vi.useFakeTimers();
  const clicks = fixture('role="dialog"', "input", ">Add Ctrl+K");
  document.body.oninput = () => { document.querySelector<HTMLButtonElement>("#create")!.disabled = false; };
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (endpoint: string, init: RequestInit) => {
    requests.push((init.method ?? "GET") + " " + new URL(endpoint).pathname);
    return Response.json({ results: match && clicks.includes("create") ? [{ id: "card", source_url: url }] : [] });
  });
  let listener: Function;
  const tab = { id: 1, status: "complete" };
  vi.stubGlobal("chrome", {
    runtime: { onMessage: { addListener(fn: Function) { listener = fn; } } },
    tabs: {
      query: async () => [tab], get: async () => tab, update: async () => tab,
      sendMessage: (_: number, msg: unknown) => new Promise(resolve => listener(msg, {}, resolve)),
    },
  });
  vi.resetModules();
  await import("../src/content/recall-app");
  const result = saveUrlThroughRecall(url);
  await vi.advanceTimersByTimeAsync(1);
  expect(clicks).toEqual(["add", "create"]);
  expect(requests).toEqual(["GET /api/v1/cards", "GET /api/v1/cards"]);
  await vi.advanceTimersByTimeAsync(6000);
  expect((await result).confirmed).toBe(match);
  document.body.oninput = null;
});

it("ignores another modal and an outer Create surrounding the new editor", async () => {
  document.body.innerHTML = "<button>Add</button>";
  document.querySelector("button")!.onclick = () => {
    document.body.insertAdjacentHTML("beforeend", `
      <div role="dialog"><h2>New project</h2><input type="url"><button>Create</button></div>
      <div><button>Create</button>
        <section><h2>Add Content</h2><input placeholder="Paste up to 10 links"><button id="right">Create</button></section>
      </div>`);
  };
  const clicked = vi.fn();
  document.body.onclick = e => clicked((e.target as HTMLElement).id);
  await runAddContentFlow(document, app, url, { timeoutMs: 300, confirmViaApi: true });
  expect(document.querySelector("input")!.value).toBe("");
  expect(clicked).toHaveBeenLastCalledWith("right");
});
