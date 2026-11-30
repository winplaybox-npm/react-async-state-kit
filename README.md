# react-async-state-kit

[![CI](https://github.com/winplaybox-npm/react-async-state-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/winplaybox-npm/react-async-state-kit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/react-async-state-kit.svg)](https://www.npmjs.com/package/react-async-state-kit)

Race-safe, typed async state for React. One discriminated union instead of `isLoading`/`isError` booleans, stale-response protection, `AbortSignal` support, retry/reset, and clean unmount. Zero dependencies; React is a peer dependency (18 or 19).

## Install

```sh
npm install react-async-state-kit
```

## Usage

```tsx
import { useAsync, matchAsync } from 'react-async-state-kit';

function UserSearch() {
  const { state, run, retry, abort } = useAsync(
    async (signal, query: string) => {
      const res = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as User[];
    },
    { keepPreviousData: true },
  );

  return (
    <>
      <input aria-label="Search users" onChange={(e) => run(e.target.value)} />
      <div aria-live="polite" aria-busy={state.status === 'pending'}>
        {matchAsync(state, {
          idle: () => null,
          pending: (previous) => (previous ? <List users={previous} /> : <p>Loading…</p>),
          success: (users) => <List users={users} />,
          error: (error) => (
            <p role="alert">
              {(error as Error).message} <button onClick={retry}>Retry</button>
            </p>
          ),
        })}
      </div>
      {state.status === 'pending' && <button onClick={abort}>Cancel</button>}
    </>
  );
}
```

Load on mount and when dependencies change:

```tsx
const { state } = useAsync((signal) => fetchUser(id, signal), { immediate: true, deps: [id] });
```

## State

```ts
type AsyncState<T, E> =
  | { status: 'idle'; data: T | undefined }
  | { status: 'pending'; data: T | undefined }
  | { status: 'success'; data: T }
  | { status: 'error'; error: E; data: T | undefined };
```

`data` outside `success` is `initialData`, or the last successful value when `keepPreviousData: true`. `matchAsync` forces you to handle every state.

## Behaviour

- **Latest wins.** Every `run` gets a generation number; only the newest run may update state. If request A starts, then B, and B resolves first, A's result is discarded and its `run()` resolves `{ status: 'stale' }`.
- **Cancellation.** The operation receives an `AbortSignal`. Starting a new run aborts the previous one (disable with `abortPrevious: false`); `abort()`, `reset()` and unmount abort the in-flight run.
- **Errors are not swallowed.** They go to `state.error`, to the `run()` outcome and to `onError`. `run()` itself never rejects, so no unhandled rejections. Use `mapError` to turn `unknown` into your error type `E`.
- **Unmount.** In-flight work is aborted; late results never update state.
- **StrictMode.** Effects that run twice in development abort the first run; the final state is the second run's.
- **Identity.** `run`, `retry`, `reset` and `abort` keep the same identity for the component's lifetime and always call the latest `operation`/callbacks. `state` changes identity on every transition.
- **No Suspense, no cache.** Nothing is thrown to Suspense boundaries and nothing is shared between components.

## Options

| Option | Default | |
| --- | --- | --- |
| `initialData` | `undefined` | data for idle/pending/error |
| `keepPreviousData` | `false` | keep last success data while pending/error |
| `abortPrevious` | `true` | abort the in-flight run when a new one starts |
| `immediate` / `deps` | `false` / `[]` | run on mount and when deps change |
| `mapError`, `onSuccess`, `onError` | | latest version is always used |

## Framework-free core

`react-async-state-kit/core` exports `createAsyncController(operation, options)` with `run`, `retry`, `reset`, `abort`, `dispose`, `subscribe` and `getSnapshot`, for use outside React or in other frameworks. It does not import React.

## Scope

This package manages the state of **one async operation inside one component**. It is not a server-state library: there is no cache, deduplication, background refetching, pagination or invalidation. If you need those, use TanStack Query, SWR or your framework's data loader.

## License

MIT
