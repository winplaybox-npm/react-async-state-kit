import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createAsyncController, type AsyncOperation, type AsyncOptions, type AsyncState, type RunOutcome } from './core.js';

export * from './core.js';

export interface UseAsyncOptions<T, E = unknown> extends AsyncOptions<T, E> {
  /** Run automatically on mount (with no arguments) and whenever `deps` change. Default false. */
  immediate?: boolean;
  deps?: readonly unknown[];
}

export interface UseAsyncResult<T, A extends unknown[], E> {
  state: AsyncState<T, E>;
  /** Stable identity. Never rejects; returns the outcome. */
  run: (...args: A) => Promise<RunOutcome<T, E>>;
  /** Stable identity. Re-runs with the last arguments. */
  retry: () => Promise<RunOutcome<T, E>>;
  /** Stable identity. */
  reset: () => void;
  /** Stable identity. */
  abort: () => void;
}

/**
 * Race-safe async state. The latest `operation` and callbacks are always used, but
 * `run`/`retry`/`reset`/`abort` keep the same identity for the component's lifetime.
 * In-flight work is aborted on unmount and results that arrive afterwards are ignored.
 */
export function useAsync<T, A extends unknown[] = [], E = unknown>(
  operation: AsyncOperation<T, A>,
  options: UseAsyncOptions<T, E> = {},
): UseAsyncResult<T, A, E> {
  const latest = useRef({ operation, options });
  useEffect(() => {
    latest.current = { operation, options };
  });

  const [controller] = useState(() =>
    createAsyncController<T, A, E>((signal, ...args) => latest.current.operation(signal, ...args), {
      initialData: options.initialData as T,
      keepPreviousData: options.keepPreviousData ?? false,
      abortPrevious: options.abortPrevious ?? true,
      mapError: (e) => (latest.current.options.mapError ? latest.current.options.mapError(e) : (e as E)),
      onSuccess: (d) => latest.current.options.onSuccess?.(d),
      onError: (e) => latest.current.options.onError?.(e),
    }),
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);

  // Abort on unmount. Not dispose(): StrictMode re-runs effects on the same controller.
  useEffect(() => () => controller.abort(), [controller]);

  const immediate = options.immediate ?? false;
  useEffect(() => {
    if (!immediate) return;
    void controller.run(...([] as unknown as A));
    return () => controller.abort();
  }, [controller, immediate, ...(options.deps ?? [])]);

  const run = useCallback((...args: A) => controller.run(...args), [controller]);
  return useMemo(
    () => ({ state, run, retry: controller.retry, reset: controller.reset, abort: controller.abort }),
    [state, run, controller],
  );
}

/** Exhaustive matcher over AsyncState. */
export function matchAsync<T, E, R>(
  state: AsyncState<T, E>,
  cases: {
    idle: (data: T | undefined) => R;
    pending: (data: T | undefined) => R;
    success: (data: T) => R;
    error: (error: E, data: T | undefined) => R;
  },
): R {
  switch (state.status) {
    case 'idle':
      return cases.idle(state.data);
    case 'pending':
      return cases.pending(state.data);
    case 'success':
      return cases.success(state.data);
    case 'error':
      return cases.error(state.error, state.data);
  }
}
