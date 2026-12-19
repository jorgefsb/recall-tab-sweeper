export type UiOutcome = "saved" | "duplicate" | "error" | "signed-out" | "unknown";

const ADD_LABEL = /^(add|add content|\+|new)$/i;
const SAVE_LABEL = /^(save|save to recall|add|add content|import|submit|save \d+ cards?)$/i;
const CANCEL_LABEL = /^(cancel|close|back|not now)$/i;
const URL_PLACEHOLDER = /url|link|paste|http|website|content/i;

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
): HTMLElement | null {
  const nodes = [...root.querySelectorAll("button, [role='button'], a, input[type='submit']")];
  for (const node of nodes) {
    if (!visible(node)) continue;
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
    (root.querySelector('[data-testid*="add" i], [aria-label*="Add" i]') as HTMLElement | null)
  );
}

export function findUrlField(root: ParentNode): HTMLElement | null {
  const candidates = [
    ...root.querySelectorAll(
      'input[type="url"], input[type="text"], input:not([type]), textarea, [contenteditable="true"], [role="textbox"]',
    ),
  ];
  for (const node of candidates) {
    if (!visible(node)) continue;
    const el = node as HTMLInputElement;
    const hint = `${el.placeholder ?? ""} ${el.name ?? ""} ${el.id ?? ""} ${el.getAttribute("aria-label") ?? ""}`;
    if (URL_PLACEHOLDER.test(hint) || el.type === "url") return el;
  }
  return (candidates.find((node) => visible(node)) as HTMLElement | undefined) ?? null;
}

export function findSaveButton(root: ParentNode): HTMLElement | null {
  return findClickableByLabel(root, SAVE_LABEL, CANCEL_LABEL);
}

export function interpretOutcome(text: string): UiOutcome {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "unknown";
  if (/sign in|log in to continue|session expired/i.test(t) && /recall/i.test(t)) {
    return "signed-out";
  }
  if (
    /already (saved|exists|in your (library|knowledge))|open card|duplicate/i.test(t)
  ) {
    return "duplicate";
  }
  if (
    /couldn't add|could not add|failed to (save|add)|unable to (save|add)|something went wrong|not supported|invalid url/i.test(
      t,
    )
  ) {
    return "error";
  }
  if (
    /saved to recall|page saved|card created|added to (your )?(library|knowledge)|successfully (saved|added)/i.test(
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
 * Confirmation is inferred only from Recall's own UI copy — never invented.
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
      detail: "Sign in to Recall at app.getrecall.ai (or app.recall.it) in this browser profile.",
    };
  }

  const addButton = await wait("Looking for Add Content", () => findAddButton(doc));
  if (!addButton) {
    if (isSignedOut(doc, href)) {
      return {
        outcome: "signed-out",
        detail: "Sign in to Recall at app.getrecall.ai (or app.recall.it) in this browser profile.",
      };
    }
    return {
      outcome: "unknown",
      detail: "Couldn't find Recall's Add button. Open app.getrecall.ai, stay signed in, and try again.",
    };
  }
  addButton.click();

  const field = await wait("Waiting for URL field", () => findUrlField(doc));
  if (!field) {
    return {
      outcome: "unknown",
      detail: "Couldn't find the Add Content URL field. Is the Recall app fully loaded?",
    };
  }
  field.focus();
  setNativeValue(field, pageUrl);

  const saveButton = findSaveButton(doc);
  if (saveButton) {
    saveButton.click();
  } else {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  }

  options.onProgress?.({ step: "Waiting for Recall to confirm" });
  while (now() < deadline) {
    if (options.isCancelled?.()) {
      return { outcome: "error", detail: "Cancelled before Recall confirmed the save." };
    }
    const outcome = interpretOutcome(doc.body.innerText || "");
    if (outcome === "saved" || outcome === "duplicate" || outcome === "error" || outcome === "signed-out") {
      return { outcome, detail: outcome };
    }
    await sleep(300);
  }

  return {
    outcome: "unknown",
    detail: "Recall did not confirm the save before the timeout. The tab was not closed.",
  };
}
