# Recall Tab Sweeper

Open-source **Manifest V3** extension for **Google Chrome** and **Microsoft Edge**. It clears tab overload by sending each open tab through [Recall](https://www.recall.it)’s real save + summarization pipeline, **one at a time**, and closing a tab **only after Recall confirms the save**.

Failed, timed-out, and cancelled tabs stay open. The extension never invents a success.

## Install (unpacked)

You load the built `dist/` folder. That same folder works in Chrome and in Edge.

```bash
npm install
npm test
npm run build
```

### Chrome

1. Open `chrome://extensions`
2. Turn on **Developer mode**
3. **Load unpacked** and choose this repo’s `dist/` folder
4. Pin **Recall Tab Sweeper** next to the official Recall extension

### Microsoft Edge

1. Open `edge://extensions`
2. Turn on **Developer mode**
3. **Load unpacked** and choose the same `dist/` folder

Minimum browser: Chrome / Edge **116+** (side panel API).

Sign in to Recall in the same browser profile at [app.getrecall.ai](https://app.getrecall.ai) or [app.recall.it](https://app.recall.it). Optionally add a Recall API key (see below).

## Single-tab mode (Unitario)

- Click the extension icon → **Save this tab**
- Persistent toggle: **Close tab after saving** (`chrome.storage.sync`)
- Keyboard shortcut (default): **Alt+Shift+S**  
  Change it at `chrome://extensions/shortcuts` or `edge://extensions/shortcuts`

Recall’s own extension uses Alt+S. This one uses Alt+Shift+S on purpose.

## Batch mode (En bloque / Tab Sweeper)

Open the **side panel** from the popup (**Open Tab Sweeper**) or **Alt+Shift+L**. Batch work runs there so closing the popup does not abort the queue.

Alt+Shift+W cannot be the default. On Windows and Linux, Chrome reserves Alt+Shift+W for **Close tab group**, so a suggested extension shortcut of Alt+Shift+W is stored and then left unassigned.

- Lists savable tabs in the current window (optional: all windows)
- Skips internal pages: `chrome://`, `edge://`, `about:`, `chrome-extension://`, and the Recall app itself (`app.getrecall.ai`, `app.recall.it`)
- Optional: skip pinned tabs (on by default)
- Select all / deselect all / per-tab checkboxes
- **Sequential** processor (never a parallel flood) with a configurable pacing delay
- Persistent toggle: **Auto-close each tab after confirmed save**
- Live statuses: `Queued`, `Saving to Recall`, `Saved & Closed`, `Saved (kept open)`, `Failed — kept open`, `Cancelled — kept open`
- Pause / Resume / Cancel
- **Retry failed** (only those tabs; successes are left alone)

## How Recall integration actually works

Investigation (December 2026):

| Path | What it can do |
| --- | --- |
| Official REST API (`https://backend.recall.it/api/v1`, alias `https://backend.getrecall.ai/api/v1`) | **Read-only.** List/search cards. A write API is on Recall’s roadmap and is **not** available. |
| Recall Chrome extension `ldbooahljamnocpaahaidnmlgfklbben` | Official one-click save (Alt+S). Other extensions cannot invoke its commands. |
| Recall web app Add Content | Documented way to paste a URL and create a knowledge card. Default summarization still runs. |
| Save-by-URL deep link (`/add?url=`) | **Does not exist** (open feature request on Recall’s board). |

This extension therefore:

1. **Triggers** a save by driving the signed-in **Add Content** UI on `app.getrecall.ai` / `app.recall.it` (one URL at a time). That is Recall’s own ingest pipeline, not a fake bookmark.
2. **Verifies** the save, when you provide an API key, by polling the official endpoint  
   `GET /cards?source_url_contains=…` until a card with that source URL appears.
3. **Closes** the original tab only if that confirmation happened and auto-close is enabled.

Create an API key in Recall: **Settings → API & MCP**. Keys start with `sk_`. The key is stored in `chrome.storage.local` on this device only — never in `sync`, never in the repo.

Without a key, the extension can still use Recall’s **on-screen** confirmation (for example “Saved to Recall” or “already in your library”). Only **new** UI copy after the save click counts — a leftover toast from an earlier tab cannot confirm the next one. Ambiguous UI is treated as failure. You can turn UI-only mode off in Settings so a key is required.

### Limitations

- You must already be signed in to Recall in this profile.
- Pasting a URL fetches what Recall can see at that address. For paywalled or login-walled pages, save those with Recall’s own extension (it reads the rendered tab) and leave auto-close off here, or save them individually.
- If Recall redesigns Add Content, UI automation may need a selector update. With an API key, **API confirmation remains the source of truth**.
- When Recall ships a write API, it can be added as a third mode without changing the close-safety invariant.

## Safety guarantees

- A tab is closed only after `saveConfirmed && autoClose && !failed && !timedOut && !cancelled`.
- Timeouts, UI misses, HTTP errors, and cancel **never** close the tab.
- After a confirmed save, the tab is closed only if it still shows the saved URL (`url` or `pendingUrl`). A navigation in between keeps it open.
- The queue is strictly sequential. The next tab does not start until the current one has settled, plus the pacing delay.
- Duplicate URLs already in Recall count as confirmed (idempotent); they may be closed if auto-close is on, because the knowledge is already there.

## Development

```bash
npm install
npm test
npm run build     # typecheck + icons + dist/
npm run dev       # watch build
```

Load `dist/` as an unpacked extension after each build.

## License

[MIT](./LICENSE)
