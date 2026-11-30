export type AsyncState<T, E = unknown> =
  | { readonly status: 'idle'; readonly data: T | undefined }
  | { readonly status: 'pending'; readonly data: T | undefined }
  | { readonly status: 'success'; readonly data: T }
  | { readonly status: 'error'; readonly error: E; readonly data: T | undefined };

export type RunOutcome<T, E = unknown> =
  | { readonly status: 'success'; readonly data: T }
  | { readonly status: 'error'; readonly error: E }
  /** A newer run started (or reset/abort was called) before this one settled; its result was discarded. */
  | { readonly status: 'stale' }
  | { readonly status: 'aborted' };

export type AsyncOperation<T, A extends unknown[]> = (signal: AbortSignal, ...args: A) => Promise<T>;

export interface AsyncOptions<T, E = unknown> {
  initialData?: T;
  /** Keep the last successful data while pending/error. Default false (data resets to initialData). */
  keepPreviousData?: boolean;
  /** Abort the in-flight run when a new one starts. Default true. Stale results are discarded either way. */
  abortPrevious?: boolean;
  /** Convert unknown thrown values into your error type. */
  mapError?: (error: unknown) => E;
  onSuccess?: (data: T) => void;
  onError?: (error: E) => void;
}

export interface AsyncController<T, A extends unknown[], E = unknown> {
  getSnapshot(): AsyncState<T, E>;
  subscribe(listener: () => void): () => void;
  run(...args: A): Promise<RunOutcome<T, E>>;
  /** Re-run with the arguments of the last run (or none). */
  retry(): Promise<RunOutcome<T, E>>;
  /** Abort the in-flight run and return to idle (with initialData). */
  reset(): void;
  /** Abort the in-flight run; state returns to idle keeping current data. */
  abort(): void;
  /** Abort and stop all future updates. */
  dispose(): void;
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted && (error === signal.reason || (error instanceof Error && error.name === 'AbortError'));
}

export function createAsyncController<T, A extends unknown[] = [], E = unknown>(
  operation: AsyncOperation<T, A>,
  options: AsyncOptions<T, E> = {},
): AsyncController<T, A, E> {
  const listeners = new Set<() => void>();
  let state: AsyncState<T, E> = { status: 'idle', data: options.initialData };
  let generation = 0;
  let inflight: AbortController | undefined;
  let lastArgs: A | undefined;
  let disposed = false;
  let lastSuccess: T | undefined = options.initialData;

  const set = (next: AsyncState<T, E>) => {
    if (disposed) return;
    state = next;
    for (const l of [...listeners]) l();
  };
  const carried = () => (options.keepPreviousData ? lastSuccess : options.initialData);
  const cancelInflight = () => {
    generation++;
    if (inflight) {
      inflight.abort(new DOMException('The operation was superseded or cancelled.', 'AbortError'));
      inflight = undefined;
    }
  };

  const run = async (...args: A): Promise<RunOutcome<T, E>> => {
    if (disposed) return { status: 'aborted' };
    lastArgs = args;
    const previous = inflight;
    const id = ++generation;
    if (options.abortPrevious !== false && previous) previous.abort(new DOMException('Superseded by a newer run.', 'AbortError'));
    const controller = new AbortController();
    inflight = controller;
    set({ status: 'pending', data: carried() });
    try {
      const data = await operation(controller.signal, ...args);
      if (id !== generation || disposed) return { status: 'stale' };
      inflight = undefined;
      lastSuccess = data;
      set({ status: 'success', data });
      options.onSuccess?.(data);
      return { status: 'success', data };
    } catch (raw) {
      if (id !== generation || disposed) return isAbortError(raw, controller.signal) ? { status: 'aborted' } : { status: 'stale' };
      inflight = undefined;
      if (isAbortError(raw, controller.signal)) {
        set({ status: 'idle', data: state.data });
        return { status: 'aborted' };
      }
      const error = options.mapError ? options.mapError(raw) : (raw as E);
      set({ status: 'error', error, data: carried() });
      options.onError?.(error);
      return { status: 'error', error };
    }
  };

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    run,
    retry: () => run(...((lastArgs ?? []) as A)),
    reset() {
      cancelInflight();
      lastSuccess = options.initialData;
      set({ status: 'idle', data: options.initialData });
    },
    abort() {
      if (!inflight) return;
      cancelInflight();
      set({ status: 'idle', data: state.data });
    },
    dispose() {
      cancelInflight();
      disposed = true;
      listeners.clear();
    },
  };
}
