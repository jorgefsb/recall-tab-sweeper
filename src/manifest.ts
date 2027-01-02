import { defineManifest } from "@crxjs/vite-plugin";

export default defineManifest({
  manifest_version: 3,
  name: "Recall Tab Sweeper",
  version: "1.1.1",
  description:
    "Guarda tus pestañas una por una en Recall y ciérralas solo cuando Recall confirme que se guardaron.",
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
  permissions: ["tabs", "storage", "sidePanel", "alarms"],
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
      description: "Guardar la pestaña activa en Recall y cerrarla si esa opción está activada",
    },
    "open-sweeper": {
      // Alt+Shift+W is Chrome's Close tab group shortcut on Windows and Linux.
      // Chrome records the suggestion and leaves the command unassigned.
      suggested_key: {
        default: "Alt+Shift+L",
        mac: "Alt+Shift+L",
      },
      description: "Abrir el panel lateral de Recall Tab Sweeper",
    },
  },
});
