import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type RunnerState } from "../src/lib/types";

const first = { id: 1, windowId: 4, url: "https://a.test/page#one", pinned: false };
const second = { ...first, id: 2, url: "https://b.test/post" };
const app = { ...first, id: 9, url: "https://app.recall.it/", status: "complete" };
const items = [first, second].map(tab => ({ ...tab, tabId: tab.id, id: String(tab.id), status: "queued" }));
const cards = (...tabs: { url: string }[]) => Response.json({
  results: tabs.map(tab => ({ id: "card", source_url: tab.url })), total_count: tabs.length,
});
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const event = () => ({ addListener: vi.fn() });

async function boot(status?: string) {
  const local: Record<string, any> = { recallApiKey: "fixture" };
  if (status) local.runnerState = { status, currentId: "1", items: [
    { ...items[0], status: "saving" }, items[1], { status: "saved-kept" },
  ] };
  const storage = (store: Record<string, any>) => ({
    get: vi.fn(async (key: string) => ({ [key]: structuredClone(store[key]) })),
    set: vi.fn(async (data: object) => { Object.assign(store, structuredClone(data)); }),
    remove: vi.fn(async (key: string) => { delete store[key]; }),
  });
  const tabs = {
    query: vi.fn(async (q: chrome.tabs.QueryInfo) => q.url ? [app] : q.active ? [first] :
      [first, second, app, { ...first, id: 3, pinned: true }, { ...first, id: 5, url: "edge://settings" }]),
    get: vi.fn(async (id: number): Promise<any> => id === 9 ? app : id === 2 ? second : first),
    remove: vi.fn(async (_id: number) => undefined),
    update: vi.fn(async () => app),
    sendMessage: vi.fn(async (): Promise<any> => ({ ok: true, outcome: "submitted" })),
  };
  const runtime = { onMessage: event(), onConnect: event(), onInstalled: event(), connect: vi.fn(),
    getURL: (path: string) => path, sendMessage: vi.fn() };
  const commands = { onCommand: event(), getAll: async () => [{ name: "open-sweeper", shortcut: "" }] };
  const badge = vi.fn(async (_data: object) => undefined);
  const open = vi.fn(async (_data: object) => undefined);
  const sync = storage({ settings: { ...DEFAULT_SETTINGS, pacingMs: 750, saveTimeoutMs: 15000 } });
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => cards(first, second));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("chrome", { tabs, runtime, commands, storage: { local: storage(local), sync },
    sidePanel: { open, setPanelBehavior: vi.fn() }, action: { setBadgeText: badge, setBadgeBackgroundColor: async () => {} },
    alarms: { onAlarm: event(), clear: vi.fn(), create: vi.fn() },
  });
  await import("../src/background/service-worker");
  const command = commands.onCommand.addListener.mock.calls[0][0];
  const listener = runtime.onMessage.addListener.mock.calls[0][0];
  runtime.sendMessage.mockImplementation(message => new Promise(resolve => {
    expect(listener(message, {}, resolve)).toBe(true);
  }));
  const send = (type: string, data = {}) => runtime.sendMessage({ type, ...data });
  const start = (count = 2) => send("START_SWEEP", { items: items.slice(0, count), autoClose: true });
  const state = (): RunnerState => local.runnerState;
  return { tabs, send, command, badge, open, sync, fetch, start, state, runtime };
}

beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

function loadMarkup(page: string) {
  document.body.innerHTML = readFileSync("src/" + page + "/index.html", "utf8").split("<body>")[1].split("<script")[0];
}
const click = (id: string) => document.getElementById(id)!.click();

it("popup persists the close toggle and opens the panel directly", async () => {
  const { tabs, open, runtime } = await boot();
  loadMarkup("popup");
  await import("../src/popup/main");
  await tick();
  expect(document.getElementById("shortcut-warning")!.textContent).toContain("Alt+Shift+W");
  click("open-sweeper");
  expect(open).toHaveBeenCalledWith({ windowId: 4 });
  expect(runtime.sendMessage).not.toHaveBeenCalledWith({ type: "OPEN_SIDE_PANEL" });
  click("close-after-save");
  await tick();
  click("save-active");
  await tick();
  expect(document.getElementById("result")!.textContent).toContain("sigue abierta");
  expect(tabs.remove).not.toHaveBeenCalled();
  click("close-after-save");
  await tick();
  click("save-active");
  await tick();
  expect(tabs.remove).toHaveBeenCalledWith(1);
});

it("Alt+Shift+S targets the command tab and badges failures and rejections", async () => {
  const { command, tabs, badge, sync } = await boot();
  command("save-active-tab", { ...first, url: "edge://settings" });
  await tick();
  expect(badge).toHaveBeenLastCalledWith({ text: "!" });
  badge.mockClear();
  sync.get.mockRejectedValueOnce(new Error("storage"));
  command("save-active-tab", first);
  await tick();
  expect(badge).toHaveBeenCalledWith({ text: "!" });
  command("save-active-tab", second);
  await tick();
  expect(tabs.remove.mock.calls).toEqual([[2]]);
  expect(badge).toHaveBeenLastCalledWith({ text: "" });
});

it("Alt+Shift+W opens synchronously in the command window and badges rejection", async () => {
  const { command, open, badge } = await boot();
  open.mockRejectedValueOnce(new Error("gesture"));
  command("open-sweeper", { windowId: 14 });
  expect(open).toHaveBeenCalledWith({ windowId: 14 });
  await tick();
  expect(badge).toHaveBeenCalledWith({ text: "!" });
});

it("locks singles and batches synchronously and releases on failure", async () => {
  const { start, send, fetch } = await boot();
  fetch.mockResolvedValueOnce(new Response("", { status: 401 }));
  const single = send("SAVE_ACTIVE");
  expect((await send("SAVE_ACTIVE")).ok).toBe(false);
  expect((await start()).ok).toBe(false);
  expect((await single).ok).toBe(false);
  const batch = start(1);
  expect((await send("SAVE_ACTIVE")).ok).toBe(false);
  expect((await batch).ok).toBe(true);
  await tick();
  expect((await send("SAVE_ACTIVE")).ok).toBe(true);
});

it("side panel lists eligible tabs and paces sequential saves after completion", async () => {
  const { fetch, tabs, state } = await boot();
  loadMarkup("sidepanel");
  await import("../src/sidepanel/main");
  await tick();
  expect(document.querySelectorAll("#tab-list input")).toHaveLength(2);
  click("skip-pinned");
  await tick();
  expect(document.querySelectorAll("#tab-list input")).toHaveLength(3);
  click("skip-pinned");
  await tick();
  let finish!: (r: Response) => void;
  fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  click("start");
  await tick(1500);
  expect(fetch).toHaveBeenCalledTimes(1);
  finish(cards(first));
  await tick(749);
  expect(tabs.remove.mock.calls).toEqual([[1]]);
  expect(fetch).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(tabs.remove.mock.calls).toEqual([[1], [2]]);
  expect(state().status).toBe("idle");
});

it.each([{ pinned: true }, { url: "edge://settings" }, { url: second.url }, { pendingUrl: second.url }])(
  "rejects changed selection %j before saving", async change => {
    const { tabs, fetch, state, start } = await boot();
    tabs.get.mockResolvedValueOnce({ ...first, ...change });
    await start(1);
    await tick();
    expect(state().items[0].status).toBe("failed-kept");
    expect(fetch).not.toHaveBeenCalled();
    expect(tabs.remove).not.toHaveBeenCalled();
  });

it.each([{ url: "https://a.test/page#two" }, { pendingUrl: second.url }, { url: second.url, pendingUrl: first.url }, null])(
  "refuses changed or missing tab at close %j", async change => {
    const { tabs, send } = await boot();
    tabs.get.mockResolvedValueOnce(change && { ...first, ...change });
    expect((await send("SAVE_ACTIVE")).ok).toBe(false);
    expect(tabs.remove).not.toHaveBeenCalled();
  });

it("rechecks pinning after confirmation", async () => {
  const { tabs, start, state } = await boot();
  tabs.get.mockResolvedValueOnce(first).mockResolvedValueOnce({ ...first, pinned: true });
  await start(1);
  await tick();
  expect(state().items[0].status).toBe("saved-kept");
  expect(tabs.remove).not.toHaveBeenCalled();
});

it("pause holds closure until resume and idle pause cannot block retry", async () => {
  const { send, start, fetch, tabs, state } = await boot();
  let finish!: (r: Response) => void;
  fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await start();
  await tick();
  await send("PAUSE_SWEEP");
  finish(cards(first));
  await tick(1000);
  expect(state().status).toBe("paused");
  expect(tabs.remove).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(new Response("", { status: 403 }));
  await send("RESUME_SWEEP");
  await tick(800);
  expect(state().items.map(x => x.status)).toEqual(["saved-closed", "failed-kept"]);
  expect((await send("PAUSE_SWEEP")).ok).toBe(false);
  expect((await send("RETRY_FAILED")).ok).toBe(true);
  await tick();
  expect(state().items.map(x => x.tabId)).toEqual([2]);
  expect(tabs.remove.mock.calls).toEqual([[1], [2]]);
});

it("cancel during final tab lookup prevents closure and the next save", async () => {
  const { send, start, fetch, tabs, state } = await boot();
  let finish!: (tab: object) => void;
  tabs.get.mockResolvedValueOnce(first).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await start();
  await tick();
  await send("CANCEL_SWEEP");
  finish(first);
  await tick(1000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(tabs.remove).not.toHaveBeenCalled();
  expect(state().items[1].status).toBe("cancelled-kept");
});

it.each(["running", "paused"])("recovers interrupted %s without success", async status => {
  const { send, tabs } = await boot(status);
  const { state } = await send("GET_RUNNER_STATE");
  expect(state.status).toBe("idle");
  expect(state.items.map((x: any) => x.status)).toEqual(["failed-kept", "failed-kept", "saved-kept"]);
  expect(tabs.remove).not.toHaveBeenCalled();
});

it.each([true, false])("GET /cards confirms only a matching card after submission (%s)", async match => {
  const { tabs, fetch, send } = await boot();
  fetch.mockResolvedValueOnce(cards()).mockImplementation(async () => cards(match ? first : second));
  const result = send("SAVE_ACTIVE");
  await tick(16000);
  expect((await result).ok).toBe(match);
  expect(tabs.remove).toHaveBeenCalledTimes(Number(match));
  expect(tabs.sendMessage).toHaveBeenCalledTimes(1);
  for (const [endpoint, init] of fetch.mock.calls) {
    expect(new URL(endpoint).pathname).toBe("/api/v1/cards");
    expect(init.method ?? "GET").toBe("GET");
    expect(init.headers).toMatchObject({ Authorization: "Bearer fixture" });
  }
});

it.each(["missing", "closed", "undefined"])("retries only missing receivers (%s)", async mode => {
  const { tabs, fetch, send } = await boot();
  fetch.mockResolvedValueOnce(cards());
  if (mode === "undefined") tabs.sendMessage.mockResolvedValueOnce(undefined);
  else tabs.sendMessage.mockRejectedValueOnce(new Error(mode === "closed" ? "Message channel closed" : "Receiving end does not exist."));
  const result = send("SAVE_ACTIVE");
  await tick(500);
  expect((await result).ok).toBe(mode === "missing");
  expect(tabs.sendMessage).toHaveBeenCalledTimes(mode === "missing" ? 2 : 1);
  expect(tabs.remove).toHaveBeenCalledTimes(Number(mode === "missing"));
});

it("keeps UI-only confirmations open in single and batch mode", async () => {
  const { tabs, send, start, state } = await boot();
  await send("SET_API_KEY", { apiKey: "" });
  tabs.sendMessage.mockResolvedValue({ ok: true, outcome: "saved" });
  expect(await send("SAVE_ACTIVE")).toMatchObject({ ok: true, closed: false });
  await start(1);
  await tick();
  expect(state().items[0].status).toBe("saved-kept");
  expect(tabs.remove).not.toHaveBeenCalled();
});

it("cancel stops a pending delivery retry and leaves both tabs open", async () => {
  const { start, send, fetch, tabs, state } = await boot();
  fetch.mockResolvedValueOnce(cards());
  tabs.sendMessage.mockRejectedValueOnce(new Error("Receiving end does not exist."));
  await start();
  await tick();
  expect(tabs.sendMessage).toHaveBeenCalledTimes(1);
  await send("CANCEL_SWEEP");
  await tick(1000);
  expect(tabs.sendMessage).toHaveBeenCalledTimes(1);
  expect(tabs.remove).not.toHaveBeenCalled();
  expect(state().items.map(i => i.status)).toEqual(["cancelled-kept", "cancelled-kept"]);
});

it("checks a candidate key with GET /cards without replacing the saved key", async () => {
  const { send, fetch } = await boot();
  const apiKey = "sk_" + "fixture";
  expect(await send("TEST_API_KEY", { apiKey })).toEqual({ ok: true, cardCount: 2 });
  const [endpoint, init] = fetch.mock.calls[0];
  expect(new URL(endpoint).pathname).toBe("/api/v1/cards");
  expect(init).toMatchObject({ method: "GET", headers: { Authorization: "Bearer " + apiKey } });
  await send("SAVE_ACTIVE");
  expect(fetch.mock.calls[1][1].headers).toMatchObject({ Authorization: "Bearer fixture" });
});

it("retry honors a disabled batch close toggle", async () => {
  const { start, send, fetch, tabs, state } = await boot();
  fetch.mockResolvedValueOnce(new Response("", { status: 401 }));
  await start(1);
  await tick();
  expect((await send("RETRY_FAILED", { autoClose: false })).ok).toBe(true);
  await tick();
  expect(state().items[0].status).toBe("saved-kept");
  expect(tabs.remove).not.toHaveBeenCalled();
});

it("honors cancel before the first batch storage write", async () => {
  const { start, send, fetch, state, tabs } = await boot();
  const pending = start();
  expect((await send("CANCEL_SWEEP")).ok).toBe(true);
  await pending;
  await tick();
  expect(fetch).not.toHaveBeenCalled();
  expect(tabs.remove).not.toHaveBeenCalled();
  expect(state().items.map(i => i.status)).toEqual(["cancelled-kept", "cancelled-kept"]);
});

it("bounds a stuck channel without redelivery and releases the lock", async () => {
  const { send, tabs, fetch } = await boot();
  fetch.mockResolvedValueOnce(cards());
  tabs.sendMessage.mockImplementationOnce(() => new Promise(() => {}));
  const pending = send("SAVE_ACTIVE");
  await tick(17000);
  expect((await pending).ok).toBe(false);
  expect(tabs.sendMessage).toHaveBeenCalledTimes(1);
  expect(tabs.remove).not.toHaveBeenCalled();
  expect((await send("SAVE_ACTIVE")).ok).toBe(true);
});

it("worker drives Add Content and closes only after Create and API confirmation", async () => {
  const { send, runtime, tabs, fetch } = await boot();
  await import("../src/content/recall-app");
  const content = runtime.onMessage.addListener.mock.calls[1][0];
  tabs.sendMessage.mockImplementation((...args: any[]) => new Promise(resolve => content(args[1], {}, resolve)));
  const steps: string[] = [];
  document.body.innerHTML = '<input placeholder="Search your knowledge"><button>Add</button>';
  document.querySelector("button")!.onclick = () => {
    steps.push("Add");
    document.body.insertAdjacentHTML("beforeend", `<section><h2>Add Content</h2>
      <textarea placeholder="Paste up to 10 links: YouTube videos, articles, podcasts, and more"></textarea>
      <button disabled>Create</button></section>`);
    const field = document.querySelector("textarea")!;
    const create = document.querySelector<HTMLButtonElement>("section button")!;
    field.oninput = () => { create.disabled = field.value !== first.url; };
    create.onclick = () => { steps.push("Create"); };
  };
  fetch.mockImplementation(async () => {
    steps.push("GET");
    return steps.includes("Create") ? cards(first) : cards();
  });
  tabs.remove.mockImplementation(async id => { steps.push("remove " + id); });
  expect(await send("SAVE_ACTIVE")).toMatchObject({ ok: true, closed: true });
  expect(document.querySelector("input")!.value).toBe("");
  expect(steps).toEqual(["GET", "Add", "Create", "GET", "remove 1"]);
});

it("rechecks selection after API lookup before delivering to Recall", async () => {
  const { start, tabs, state, fetch } = await boot();
  fetch.mockResolvedValueOnce(cards());
  tabs.get.mockImplementation(async id => id === 9 ? app : { ...first, pendingUrl: second.url });
  tabs.get.mockResolvedValueOnce(first);
  await start(1);
  await tick();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(tabs.sendMessage).not.toHaveBeenCalled();
  expect(tabs.remove).not.toHaveBeenCalled();
  expect(state().items[0].status).toBe("failed-kept");
});
