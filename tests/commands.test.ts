import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");

describe("extension commands and panel open", () => {
  it("suggests Alt+Shift+L for the sweeper, not Chrome's reserved Alt+Shift+W", () => {
    const manifest = readFileSync(resolve(root, "src/manifest.ts"), "utf8");
    const openSweeper = manifest.slice(manifest.indexOf('"open-sweeper"'));
    expect(openSweeper).toContain('default: "Alt+Shift+L"');
    expect(openSweeper).toContain('mac: "Alt+Shift+L"');
    expect(openSweeper).not.toContain('default: "Alt+Shift+W"');
    expect(openSweeper).not.toContain('mac: "Alt+Shift+W"');
  });

  it("opens the side panel from the popup click instead of the service worker", () => {
    const popup = readFileSync(resolve(root, "src/popup/main.ts"), "utf8");
    expect(popup).toContain("chrome.sidePanel.open");
    expect(popup).not.toContain('type: "OPEN_SIDE_PANEL"');
  });

  it("opens the side panel from the shortcut without awaiting first", () => {
    const worker = readFileSync(resolve(root, "src/background/service-worker.ts"), "utf8");
    const listener = worker.slice(worker.indexOf("chrome.commands.onCommand.addListener"));
    const openCall = listener.indexOf("chrome.sidePanel.open");
    const firstAwait = listener.indexOf("await ");
    expect(openCall).toBeGreaterThan(-1);
    expect(firstAwait === -1 || openCall < firstAwait).toBe(true);
  });
});
