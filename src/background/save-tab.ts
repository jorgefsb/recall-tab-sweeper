import { isSavableUrl } from "../lib/url-filter";
import { findCardBySourceUrl, pollForCard } from "../lib/recall-api";
import type { SaveResult } from "../lib/types";
import { loadApiKey, loadSettings } from "./storage";

const RECALL_APP_URLS = ["https://app.getrecall.ai/", "https://app.recall.it/"];

export function isoSkew(now: number, skewMs = 60_000): string {
  return new Date(now - skewMs).toISOString();
}

async function waitForTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab?.status === "complete") return;
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function findRecallAppTab(): Promise<chrome.tabs.Tab | null> {
  const existing = await chrome.tabs.query({
    url: ["https://app.getrecall.ai/*", "https://app.recall.it/*"],
  });
  return existing[0] ?? null;
}

async function ensureRecallAppTab(): Promise<chrome.tabs.Tab> {
  const existing = await findRecallAppTab();
  if (existing?.id) {
    await chrome.tabs.update(existing.id, { active: true });
    await waitForTabComplete(existing.id, 15_000);
    return chrome.tabs.get(existing.id);
  }
  const created = await chrome.tabs.create({ url: RECALL_APP_URLS[0], active: true });
  if (!created.id) throw new Error("No se pudo abrir Recall en el navegador.");
  await waitForTabComplete(created.id, 30_000);
  return chrome.tabs.get(created.id);
}

async function sendSaveToRecallApp(
  tabId: number,
  url: string,
  timeoutMs: number,
  confirmViaApi: boolean,
  canSend: () => Promise<boolean>,
): Promise<{ ok: boolean; outcome?: string; detail?: string; error?: string }> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (!(await canSend())) return { ok: false, error: "Se detuvo el envío. Comprueba la pestaña." };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const delivery = chrome.tabs.sendMessage(tabId, {
        type: "RECALL_APP_SAVE",
        url,
        timeoutMs,
        confirmViaApi,
      });
      // Bound a stuck channel without assuming that delivery failed.
      const response = await Promise.race([
        delivery,
        new Promise<undefined>(resolve => {
          timer = setTimeout(() => resolve(undefined), timeoutMs + 1000);
        }),
      ]);
      return response ?? { ok: false, error: "Recall no respondió. Verifica el guardado." };
    } catch (error) {
      if (!(error instanceof Error && /Receiving end does not exist\.?$/i.test(error.message))) {
        return { ok: false, error: "Se perdió la respuesta de Recall. Verifica el guardado." };
      }
      await new Promise((r) => setTimeout(r, 250));
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: "La pestaña de Recall no respondió." };
}

export async function saveUrlThroughRecall(
  pageUrl: string,
  options: {
    timeoutMs?: number;
    isCancelled?: () => boolean;
    beforeSend?: () => Promise<boolean>;
  } = {},
): Promise<SaveResult> {
  if (!isSavableUrl(pageUrl)) {
    return {
      confirmed: false,
      timedOut: false,
      cancelled: false,
      failed: true,
      alreadySaved: false,
      error: "No se pueden guardar páginas internas del navegador ni de Recall.",
    };
  }

  const settings = await loadSettings();
  const timeoutMs = options.timeoutMs ?? settings.saveTimeoutMs;
  const apiKey = (await loadApiKey()).trim();
  const cancelled = () => Boolean(options.isCancelled?.());

  if (apiKey && !cancelled()) {
    try {
      const existing = await findCardBySourceUrl(pageUrl, { apiKey });
      if (existing) {
        return {
          confirmed: true,
          timedOut: false,
          cancelled: false,
          failed: false,
          alreadySaved: true,
          cardId: existing.id,
          savedUrl: pageUrl,
        };
      }
    } catch (error) {
      return {
        confirmed: false,
        timedOut: false,
        cancelled: false,
        failed: true,
        alreadySaved: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  } else if (!settings.allowUiOnlyConfirmation) {
    return {
      confirmed: false,
      timedOut: false,
      cancelled: false,
      failed: true,
      alreadySaved: false,
      error: "Agrega una llave de API de Recall en Configuración para verificar cada guardado. La API solo permite consultas.",
    };
  }

  if (cancelled()) {
    return {
      confirmed: false,
      timedOut: false,
      cancelled: true,
      failed: false,
      alreadySaved: false,
      error: "Se canceló el guardado.",
    };
  }

  const previous = await chrome.tabs.query({ active: true, currentWindow: true });
  const previousId = previous[0]?.id;
  const recallTab = await ensureRecallAppTab();
  if (!recallTab.id) {
    return {
      confirmed: false,
      timedOut: false,
      cancelled: false,
      failed: true,
      alreadySaved: false,
      error: "No se pudo abrir Recall en el navegador.",
    };
  }

  const submittedAt = isoSkew(Date.now());
  let ui;
  try {
    ui = await sendSaveToRecallApp(recallTab.id, pageUrl, Math.min(timeoutMs, 60_000), Boolean(apiKey),
      async () => !cancelled() && (!options.beforeSend || await options.beforeSend()) && !cancelled());
  } finally {
    if (typeof previousId === "number") {
      await chrome.tabs.update(previousId, { active: true }).catch(() => undefined);
    }
  }

  if (cancelled()) {
    return {
      confirmed: false,
      timedOut: false,
      cancelled: true,
      failed: false,
      alreadySaved: false,
      error: "Se canceló el guardado.",
    };
  }

  const uiConfirmed = ui.ok && (ui.outcome === "saved" || ui.outcome === "duplicate");
  const uiSignedOut = ui.outcome === "signed-out" || /sign in/i.test(ui.error ?? ui.detail ?? "");

  if (uiSignedOut || ui.ok !== true || (!uiConfirmed && ui.outcome !== "submitted")) {
    return {
      confirmed: false,
      timedOut: false,
      cancelled: false,
      failed: true,
      alreadySaved: false,
      error: ui.detail || ui.error || "Primero inicia sesión en Recall en este perfil del navegador.",
    };
  }

  if (apiKey) {
    const polled = await pollForCard({
      apiKey,
      pageUrl,
      timeoutMs: uiConfirmed ? Math.min(20_000, timeoutMs) : timeoutMs,
      isCancelled: cancelled,
      notBeforeIso: submittedAt,
    });
    if (polled.cancelled) {
      return {
        confirmed: false,
        timedOut: false,
        cancelled: true,
        failed: false,
        alreadySaved: false,
        error: "Se canceló el guardado.",
      };
    }
    if (polled.card) {
      return {
        confirmed: true,
        timedOut: false,
        cancelled: false,
        failed: false,
        alreadySaved: ui.outcome === "duplicate",
        cardId: polled.card.id,
        savedUrl: pageUrl,
      };
    }
    return {
      confirmed: false,
      timedOut: polled.timedOut,
      cancelled: false,
      failed: true,
      alreadySaved: false,
      error: polled.timedOut
        ? "Se agotó el tiempo de espera sin que apareciera la tarjeta en la API de Recall. La pestaña sigue abierta."
        : "La API de Recall no confirmó que se guardara esta dirección. La pestaña sigue abierta.",
    };
  }

  if (uiConfirmed) {
    return {
      confirmed: true,
      timedOut: false,
      cancelled: false,
      failed: false,
      alreadySaved: ui.outcome === "duplicate",
      savedUrl: pageUrl,
    };
  }

  return {
    confirmed: false,
    timedOut: ui.outcome === "unknown",
    cancelled: false,
    failed: true,
    alreadySaved: false,
    error: ui.detail || ui.error || "Recall no confirmó el guardado. La pestaña sigue abierta.",
  };
}
