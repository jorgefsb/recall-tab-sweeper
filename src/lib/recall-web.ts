export type UiOutcome = "saved" | "duplicate" | "error" | "signed-out" | "unknown";

const ADD_LABEL =
  /^(add|add content|\+|new|agregar|agregar contenido|añadir|añadir contenido|nuevo|nueva)$/i;
const SAVE_LABEL =
  /^(save|save to recall|import|submit|save \d+ cards?|guardar|guardar en recall|guardar tarjeta|importar|enviar)$/i;
const CANCEL_LABEL = /^(cancel|close|back|not now|cancelar|cerrar|atrás|atras|ahora no)$/i;
const URL_HINT = /url|link|paste|http|website|direcci[oó]n|enlace|pega|sitio/i;
const SEARCH_HINT = /search|buscar|busca|library|biblioteca|filter|filtrar/i;
const ADD_DIALOG_HINT = /add content|agregar contenido|añadir contenido|paste|pega|url|direcci[oó]n|enlace/i;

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
  if (password && /sign in|log in|welcome|iniciar sesi[oó]n|inicia sesi[oó]n/i.test(heading)) {
    return true;
  }
  return false;
}

function visible(el: Element): boolean {
  const html = el as HTMLElement;
  if (html.hidden) return false;
  const style = html.style;
  if (style.display === "none" || style.visibility === "hidden") return false;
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
    if (!visible(node)) continue;
    if (skip && (node === skip || skip.contains(node))) continue;
    const label = labelOf(node);
    if (!label) continue;
    if (exclude?.test(label)) continue;
    if (pattern.test(label)) return node as HTMLElement;
  }
  return null;
}

export function findAddButton(root: ParentNode): HTMLElement | null {
  return (
    findClickableByLabel(root, ADD_LABEL) ??
    (root.querySelector(
      '[data-testid*="add" i], [aria-label*="Add" i], [aria-label*="Agregar" i], [aria-label*="Añadir" i], [aria-label*="Anadir" i]',
    ) as HTMLElement | null)
  );
}

function fieldHint(el: HTMLElement): string {
  const input = el as HTMLInputElement;
  return `${input.placeholder ?? ""} ${input.name ?? ""} ${input.id ?? ""} ${el.getAttribute("aria-label") ?? ""}`;
}

export function isLibrarySearchField(el: Element): boolean {
  const html = el as HTMLInputElement;
  if (html.type === "search") return true;
  if (el.getAttribute("role") === "searchbox") return true;
  if (el.closest("[role='search']")) return true;
  return SEARCH_HINT.test(fieldHint(el as HTMLElement));
}

function dialogName(dialog: Element): string {
  const labelledBy = dialog.getAttribute("aria-labelledby");
  const labelled = labelledBy
    ? labelledBy
        .split(/\s+/)
        .map((id) => dialog.ownerDocument?.getElementById(id)?.textContent ?? "")
        .join(" ")
    : "";
  return `${dialog.getAttribute("aria-label") ?? ""} ${labelled} ${dialog.querySelector("h1, h2, h3")?.textContent ?? ""}`
    .replace(/\s+/g, " ")
    .trim();
}

function dialogLooksLikeAddContent(dialog: Element): boolean {
  if (ADD_DIALOG_HINT.test(dialogName(dialog))) return true;
  const fields = urlFieldsIn(dialog);
  return fields.length > 0 && Boolean(findSaveButton(dialog));
}

/** Visible Add Content dialog. Library search sits outside this root. */
export function findAddContentDialog(root: ParentNode): HTMLElement | null {
  const dialogs = [
    ...root.querySelectorAll("[role='dialog'], [role='alertdialog'], dialog"),
  ].filter((node) => visible(node)) as HTMLElement[];
  return dialogs.find((dialog) => dialogLooksLikeAddContent(dialog)) ?? null;
}

function urlFieldsIn(root: ParentNode): HTMLElement[] {
  const candidates = [
    ...root.querySelectorAll(
      'input[type="url"], input[type="text"], input:not([type]), textarea, [contenteditable="true"], [role="textbox"]',
    ),
  ];
  const usable: HTMLElement[] = [];
  for (const node of candidates) {
    if (!visible(node)) continue;
    if (isLibrarySearchField(node)) continue;
    usable.push(node as HTMLElement);
  }
  return usable;
}

/**
 * URL field inside the Add Content dialog only.
 * A document-wide search is rejected so the library search box is never filled.
 */
export function findUrlField(root: ParentNode): HTMLElement | null {
  const dialog =
    root instanceof Element && root.matches("[role='dialog'], [role='alertdialog'], dialog")
      ? (root as HTMLElement)
      : findAddContentDialog(root);
  if (!dialog) return null;

  const fields = urlFieldsIn(dialog);
  const hinted = fields.find((field) => {
    const input = field as HTMLInputElement;
    return input.type === "url" || URL_HINT.test(fieldHint(field));
  });
  if (hinted) return hinted;
  if (fields.length === 1) return fields[0] ?? null;
  return null;
}

export function findSubmitRoot(
  field: HTMLElement,
  exclude?: Element | null,
): ParentNode {
  const dialog = field.closest("form, [role='dialog'], [role='alertdialog'], dialog");
  if (dialog) return dialog;
  let node: HTMLElement | null = field.parentElement;
  while (node) {
    if (findSaveButton(node, exclude)) return node;
    node = node.parentElement;
  }
  return field.ownerDocument ?? field;
}

export function findSaveButton(
  root: ParentNode,
  exclude?: Element | null,
): HTMLElement | null {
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
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "unknown";
  if (
    (/sign in|log in to continue|session expired|inicia sesi[oó]n|iniciar sesi[oó]n|sesi[oó]n expir/i.test(
      t,
    ) &&
      /recall/i.test(t)) ||
    /inicia sesi[oó]n para continuar|sesi[oó]n expirada/i.test(t)
  ) {
    return "signed-out";
  }
  if (
    /already (saved|exists|in your (library|knowledge))|open card|duplicate|ya (est[aá]|estaba) (guardad[oa]|en tu (biblioteca|conocimiento))|ya existe|abrir tarjeta|duplicad[oa]/i.test(
      t,
    )
  ) {
    return "duplicate";
  }
  if (
    /couldn't add|could not add|failed to (save|add)|unable to (save|add)|something went wrong|not supported|invalid url|no se pudo (guardar|agregar|añadir)|algo sali[oó] mal|no (es )?compatible|url no v[aá]lida|direcci[oó]n no v[aá]lida|no se (ha )?guard[oó]|not saved|wasn'?t saved|was not saved|did not save|didn't save/i.test(
      t,
    )
  ) {
    return "error";
  }
  if (
    /saved to recall|page saved|card created|added to (your )?(library|knowledge)|successfully (saved|added)|guardad[oa] en recall|p[aá]gina guardada|tarjeta creada|añadid[oa] a (tu )?(biblioteca|conocimiento)|agregad[oa] a (tu )?(biblioteca|conocimiento)|guardad[oa] (correctamente|con [eé]xito)|se guard[oó]/i.test(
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
 * Confirmation is inferred only from Recall's own UI copy, never invented.
 */
export async function runAddContentFlow(
  doc: Document,
  href: string,
  pageUrl: string,
  options: {
    timeoutMs: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    isCancelled?: () => boolean;
    onProgress?: (progress: WebSaveProgress) => void;
  },
): Promise<{ outcome: UiOutcome; detail: string }> {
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
  addButton.click();

  const dialog = await wait("Esperando el diálogo para agregar contenido", () =>
    findAddContentDialog(doc),
  );
  if (!dialog) {
    return {
      outcome: "unknown",
      detail: "No se encontró el diálogo para agregar contenido. Abre app.getrecall.ai, inicia sesión y vuelve a intentarlo.",
    };
  }
  // The dialog shell can appear before its URL field. Keep waiting inside that
  // dialog instead of failing as soon as the shell renders.
  const field = await wait("Esperando el campo de dirección", () => {
    const current = findAddContentDialog(doc) ?? dialog;
    return findUrlField(current);
  });
  if (!field) {
    return {
      outcome: "unknown",
      detail: "No se encontró el campo para pegar la dirección dentro de Agregar contenido. La búsqueda de la biblioteca no se usa. Espera a que Recall termine de cargar y vuelve a intentarlo.",
    };
  }
  const liveDialog =
    (field.closest("[role='dialog'], [role='alertdialog'], dialog") as HTMLElement | null) ??
    findAddContentDialog(doc) ??
    dialog;
  field.focus();
  setNativeValue(field, pageUrl);

  const saveButton = await wait("Buscando el botón de guardar", () =>
    findSaveButton(liveDialog, addButton),
  );
  const beforeConfirm = doc.body.innerText || "";
  if (saveButton) {
    saveButton.click();
  } else {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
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
