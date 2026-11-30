export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Operation whose calls are controlled by the test; honours AbortSignal. */
export function controllable<T>() {
  const calls: { args: unknown[]; signal: AbortSignal; resolve: (v: T) => void; reject: (e: unknown) => void }[] = [];
  const op = (signal: AbortSignal, ...args: unknown[]) => {
    const d = deferred<T>();
    signal.addEventListener('abort', () => d.reject(signal.reason), { once: true });
    calls.push({ args, signal, resolve: d.resolve, reject: d.reject });
    return d.promise;
  };
  return { op, calls };
}
