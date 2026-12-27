/** Resolve on timeout or cancellation. The caller decides how to finish after an abort. */
export async function waitUntil(time: number, signal: AbortSignal): Promise<void> {
  while (!signal.aborted && Date.now() < time) {
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, Math.min(time - Date.now(), 60_000));
      signal.addEventListener('abort', done, { once: true });
    });
  }
}
