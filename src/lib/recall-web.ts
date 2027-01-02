export type UiOutcome = "saved" | "duplicate" | "error" | "signed-out" | "unknown";

const ADD_LABEL = /^(add(?:\s*[(\[]?\s*ctrl\s*\+?\s*k\s*[)\]]?)?|add content)$/i;
const SAVE_LABEL =
  /^(save|save to recall|import|submit|save \d+ cards?|guardar|guardar en recall)$/i;
const CANCEL_LABEL = /^(cancel|close|back|not now)$/i;
const LINK_PROMPT = /^paste up to 10 links\b/i;
const URL_PLACEHOLDER = /url|\blinks?\b|https?:|website/i;

export function isSignedOut(doc: Document, href: string): boolean {
  const url = href.toLowerCase();
  if (
    url.includes("/login") ||
    url.includes("/signin") ||
    url.includes("/sign-in") ||
    url.includes("/signup") ||
    url.includes("/sign-up") ||
    url.includes("/auth")
  ) {
    return true;
  }
  const password = doc.querySelector('input[type="password"]');
  const heading = (doc.querySelector("h1, h2")?.textContent ?? "").toLowerCase();
  if (password && /sign in|log in|welcome/i.test(heading)) return true;
  return false;
}

function visible(el: Element): boolean {
  if (el.closest('[hidden], [aria-hidden="true"], dialog:not([open])')) return false;
  for (let node: Element | null = el; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

function labelOf(el: Element): string {
  const html = el as HTMLElement;
  return (
    html.getAttribute("aria-label") ||
    html.getAttribute("title") ||
    html.textContent ||
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function findClickableByLabel(
  root: ParentNode,
  pattern: RegExp,
  exclude?: RegExp,
  skip?: Element | null,
): HTMLElement | null {
  const nodes = [...root.querySelectorAll("button, [role='button'], a, input[type='submit']")];
  for (const node of nodes) {
    if (skip && (node === skip || skip.contains(node))) continue;
    const label = labelOf(node);
    if (!label) continue;
    if (exclude?.test(label)) continue;
    if (pattern.test(label) && visible(node)) return node as HTMLElement;
  }
  return null;
}

export function findAddButton(root: ParentNode): HTMLElement | null {
  const button = findClickableByLabel(root, ADD_LABEL);
  return button?.closest(':disabled, [disabled], [aria-disabled="true"], [inert]') ? null : button;
}

const DIALOG = '[role="dialog"], [aria-modal="true"], dialog[open]';
const CONTAINER = "form, section, div";
function hasAddTitle(root: Element): boolean {
  if (/^add content$/i.test(root.getAttribute("aria-label")?.trim() ?? "")) return true;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.matches("button,[role=button]")) continue;
    for (const child of node.childNodes) {
      if (child instanceof Element) stack.push(child);
      else if (child.nodeType === 3 && /^add content$/i.test(child.textContent?.trim() ?? "") && visible(node)) return true;
    }
  }
  return false;
}

function hasDialogName(dialog: Element): boolean {
  return Boolean(dialog.querySelector('h1,h2,h3,[role="heading"]') || dialog.hasAttribute("aria-label"));
}

const SEARCH = 'input[type="search"], [role="searchbox"], [role="search"], ' +
  '[placeholder*="search" i], [placeholder*="buscar" i], [aria-label*="search" i], [aria-label*="buscar" i]';

const FIELD = 'input[type="url"], input[type="text"], input:not([type]), textarea, [contenteditable="true"], [role="textbox"]';

function fieldIn(container: Element): HTMLElement | null {
  const fields = container.querySelectorAll<HTMLElement>(FIELD);
  let fallback: HTMLElement | null = null;
  for (const el of fields) {
    if (el.closest(SEARCH) || el.matches(":disabled, [readonly]") || !visible(el)) continue;
    const hint = ["placeholder", "name", "id", "aria-label"].map(key => el.getAttribute(key)).join(" ");
    if (/search|buscar/i.test(hint)) continue;
    if (LINK_PROMPT.test(el.getAttribute("placeholder") ?? "")) return el;
    if (URL_PLACEHOLDER.test(hint) || el.matches('input[type="url"]')) fallback ??= el;
  }
  return fallback;
}

function findTarget(doc: Document, before?: { dialogs: Set<Element>; containers: Set<Element>; opener: HTMLElement }) {
  const dialogs = [...doc.querySelectorAll(DIALOG)].filter(el => !before?.dialogs.has(el) && visible(el));
  const candidates = [...dialogs];
  if (before) {
    // Walk only editor ancestors. A remounted library may contain other URL inputs.
    const seen = new Set<Element>();
    for (const field of doc.querySelectorAll(FIELD)) {
      if (field.closest(SEARCH) || field.closest(DIALOG)) continue;
      for (let el = field.closest(CONTAINER); el; el = el.parentElement?.closest(CONTAINER) ?? null) {
        if (seen.has(el) || before.containers.has(el)) break;
        seen.add(el);
        if (el.querySelector(`${SEARCH}, main, nav, [role="main"], ${DIALOG}`) || findClickableByLabel(el, ADD_LABEL)) break;
        candidates.push(el);
      }
    }
  }
  const titled = candidates.filter(hasAddTitle);
  for (const dialog of titled.length ? titled : candidates) {
    if (!titled.length) {
      if (hasDialogName(dialog)) continue;
      // Retain the legacy Save editor only when no explicit modal is loading.
      if (!dialog.matches(DIALOG) && (!before?.opener.isConnected || dialogs.length || !findSaveButton(dialog))) continue;
    }
    const field = fieldIn(dialog);
    if (field) return { dialog, field, titled: titled.length > 0 };
  }
  return null;
}

export function findUrlField(doc: Document): HTMLElement | null {
  return findTarget(doc)?.field ?? null;
}

export function findSaveButton(
  root: ParentNode,
  exclude?: Element | null,
  titled?: boolean,
): HTMLElement | null {
  if (root instanceof Element && ((titled ?? hasAddTitle(root)) || (root.matches(DIALOG) && !hasDialogName(root)))) {
    const create = findClickableByLabel(root, /^create$/i, CANCEL_LABEL, exclude);
    if (create) return create;
  }
  return findClickableByLabel(root, SAVE_LABEL, CANCEL_LABEL, exclude);
}

/** Text that appeared after `before`, so a leftover toast cannot confirm a later URL. */
export function textAdded(before: string, after: string): string {
  if (!after) return "";
  if (!before) return after;
  if (after.startsWith(before)) return after.slice(before.length);
  const beforeLines = new Set(
    before
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );
  return after
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !beforeLines.has(line))
    .join("\n");
}

export function interpretOutcome(text: string): UiOutcome {
  const t = text.replace(/\bno (?:errors?|issues?|problems?)\b[.!]?/gi, "").replace(/\s+/g, " ").trim();
  if (!t) return "unknown";
  if (/sign in|log in to continue|session expired/i.test(t) && /recall/i.test(t)) {
    return "signed-out";
  }
  if (/\b(?:not|never|no|unsuccessfully|failed|unable|cannot|couldn['’]t|wasn['’]t|isn['’]t|didn['’]t)\b/i.test(t)) {
    return "error";
  }
  if (
    /couldn't add|could not add|failed to (save|add)|unable to (save|add)|something went wrong|not supported|invalid url/i.test(
      t,
    )
  ) {
    return "error";
  }
  if (/^(?:already (?:saved|exists|in your (?:library|knowledge))|duplicate(?: card)?)[.!]?(?: open card)?$/i.test(t)) {
    return "duplicate";
  }
  if (
    /^(?:saved to recall|page saved|card created|added to (your )?(library|knowledge)|successfully (saved|added))[.!]?(?: open card)?$/i.test(
      t,
    )
  ) {
    return "saved";
  }
  return "unknown";
}

export function setNativeValue(el: HTMLElement, value: string): void {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    descriptor?.set?.call(el, value);
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  el.focus();
  el.textContent = value;
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
}

export interface WebSaveProgress {
  step: string;
}

/**
 * Drive Recall's documented in-app Add Content flow (paste one URL).
 * API mode returns immediately after submission for background verification.
 */
export async function runAddContentFlow(
  doc: Document,
  href: string,
  pageUrl: string,
  options: {
    timeoutMs: number;
    confirmViaApi?: boolean;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    isCancelled?: () => boolean;
    onProgress?: (progress: WebSaveProgress) => void;
  },
): Promise<{ outcome: UiOutcome | "submitted"; detail: string }> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + options.timeoutMs;

  const wait = async <T>(
    label: string,
    fn: () => T | null | undefined,
  ): Promise<T | null> => {
    options.onProgress?.({ step: label });
    while (now() < deadline) {
      if (options.isCancelled?.()) return null;
      const found = fn();
      if (found) return found;
      await sleep(200);
    }
    return null;
  };

  if (isSignedOut(doc, href)) {
    return {
      outcome: "signed-out",
      detail: "Inicia sesión en app.getrecall.ai o app.recall.it con este perfil del navegador.",
    };
  }

  const addButton = await wait("Buscando el botón para agregar contenido", () => findAddButton(doc));
  if (!addButton) {
    if (isSignedOut(doc, href)) {
      return {
        outcome: "signed-out",
        detail: "Inicia sesión en app.getrecall.ai o app.recall.it con este perfil del navegador.",
      };
    }
    return {
      outcome: "unknown",
      detail: "No se encontró el botón para agregar contenido. Abre app.getrecall.ai, inicia sesión y vuelve a intentarlo.",
    };
  }
  const before = {
    opener: addButton,
    dialogs: new Set([...doc.querySelectorAll(DIALOG)].filter(visible)),
    containers: new Set([...doc.querySelectorAll(CONTAINER)].filter(el => !el.closest('[hidden], [aria-hidden="true"]'))),
  };
  const cancelled = { outcome: "error" as const, detail: "Se canceló el guardado." };
  if (options.isCancelled?.()) return cancelled;
  addButton.click();

  const target = await wait("Esperando el diálogo para agregar contenido", () => findTarget(doc, before));
  if (!target) {
    return {
      outcome: "unknown",
      detail: "No se encontró el campo de URL en el diálogo para agregar contenido. No se escribió nada. Espera a que Recall termine de cargar y vuelve a intentarlo.",
    };
  }
  const { dialog, field, titled } = target;
  if (options.isCancelled?.() || !dialog.contains(field) || !field.isConnected) return cancelled;
  field.focus();
  setNativeValue(field, pageUrl);

  const enabled = (button: HTMLElement) =>
    button.isConnected && visible(button) && dialog.contains(button) &&
    !button.closest(':disabled, [disabled], [aria-disabled="true"], [inert]');
  const saveButton = await wait("Esperando que se habilite el botón de guardar", () => {
    const button = findSaveButton(dialog, addButton, titled);
    return button && enabled(button) ? button : null;
  });
  if (options.isCancelled?.()) return cancelled;
  if (!saveButton || !enabled(saveButton)) {
    return { outcome: "unknown", detail: "No se encontró un botón de guardado habilitado en el diálogo." };
  }
  const value = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.textContent;
  if (!options.confirmViaApi && (!field.isConnected || value !== pageUrl)) {
    return { outcome: "unknown", detail: "No se pudo verificar la dirección ingresada." };
  }
  const beforeConfirm = options.confirmViaApi ? "" : doc.body.innerText || "";
  saveButton.click();
  if (options.confirmViaApi) {
    return { outcome: "submitted", detail: "Solicitud enviada. Falta confirmar el guardado por API." };
  }

  options.onProgress?.({ step: "Esperando la confirmación de Recall" });
  while (now() < deadline) {
    if (options.isCancelled?.()) {
      return { outcome: "error", detail: "Se canceló la operación antes de que Recall confirmara el guardado." };
    }
    const delta = textAdded(beforeConfirm, doc.body.innerText || "");
    const outcome = interpretOutcome(delta);
    if (outcome === "saved" || outcome === "duplicate" || outcome === "error" || outcome === "signed-out") {
      const detail = {
        saved: "Guardada en Recall.",
        duplicate: "Ya estaba en Recall.",
        error: "Recall no pudo guardar esta dirección.",
        "signed-out": "Inicia sesión en Recall y vuelve a intentarlo.",
      };
      return { outcome, detail: detail[outcome] };
    }
    await sleep(300);
  }

  return {
    outcome: "unknown",
    detail: "Se agotó el tiempo de espera sin que Recall confirmara el guardado. La pestaña sigue abierta.",
  };
}
