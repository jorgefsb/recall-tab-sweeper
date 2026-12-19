export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function sleepCancellable(
  ms: number,
  isCancelled: () => boolean,
  stepMs = 100,
): Promise<"ok" | "cancelled"> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (isCancelled()) return "cancelled";
    const remaining = end - Date.now();
    await sleep(Math.min(stepMs, remaining));
  }
  return isCancelled() ? "cancelled" : "ok";
}
