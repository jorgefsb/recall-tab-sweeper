import { defineManifest } from "@crxjs/vite-plugin";

export default defineManifest({
  manifest_version: 3,
  name: "Recall Tab Sweeper",
  version: "1.0.0",
  description:
    "Save open tabs through Recall one by one and close them only after Recall confirms the save.",
  minimum_chrome_version: "116",
  icons: {
    "16": "icons/icon16.png",
    "32": "icons/icon32.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png",
  },
  action: {
    default_title: "Recall Tab Sweeper",
    default_popup: "src/popup/index.html",
    default_icon: {
      "16": "icons/icon16.png",
      "32": "icons/icon32.png",
      "48": "icons/icon48.png",
    },
  },
  side_panel: {
    default_path: "src/sidepanel/index.html",
  },
  options_ui: {
    page: "src/options/index.html",
    open_in_tab: true,
  },
  background: {
    service_worker: "src/background/service-worker.ts",
    type: "module",
  },
  content_scripts: [
    {
      matches: ["https://app.getrecall.ai/*", "https://app.recall.it/*"],
      js: ["src/content/recall-app.ts"],
      run_at: "document_idle",
    },
  ],
  permissions: ["tabs", "storage", "sidePanel", "alarms", "scripting"],
  host_permissions: [
    "https://app.getrecall.ai/*",
    "https://app.recall.it/*",
    "https://backend.getrecall.ai/*",
    "https://backend.recall.it/*",
  ],
  commands: {
    "save-active-tab": {
      suggested_key: {
        default: "Alt+Shift+S",
        mac: "Alt+Shift+S",
      },
      description: "Save the active tab to Recall (close it if that toggle is on)",
    },
    "open-sweeper": {
      suggested_key: {
        default: "Alt+Shift+W",
        mac: "Alt+Shift+W",
      },
      description: "Open the Tab Sweeper side panel",
    },
  },
});
