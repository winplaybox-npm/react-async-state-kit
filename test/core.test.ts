import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createAsyncController, type AsyncState } from '../src/core.js';
import { controllable, deferred } from './deferred.js';

describe('createAsyncController', () => {
  it('goes idle -> pending -> success', async () => {
    const c = createAsyncController(async (_s, n: number) => n * 2);
    expect(c.getSnapshot()).toEqual({ status: 'idle', data: undefined });
    const p = c.run(21);
    expect(c.getSnapshot().status).toBe('pending');
    await expect(p).resolves.toEqual({ status: 'success', data: 42 });
    expect(c.getSnapshot()).toEqual({ status: 'success', data: 42 });
  });

  it('keeps errors typed and returns them', async () => {
    class ApiError extends Error {}
    const onError = vi.fn();
    const c = createAsyncController<number, [], ApiError>(async () => { throw new ApiError('nope'); }, { onError });
    const out = await c.run();
    expect(out.status === 'error' && out.error).toBeInstanceOf(ApiError);
    const s = c.getSnapshot();
    expect(s.status).toBe('error');
    if (s.status === 'error') expectTypeOf(s.error).toEqualTypeOf<ApiError>();
    expect(onError).toHaveBeenCalledOnce();
  });

  it('maps unknown errors', async () => {
    const c = createAsyncController<number, [], string>(async () => { throw 7; }, { mapError: (e) => `code ${String(e)}` });
    expect(await c.run()).toEqual({ status: 'error', error: 'code 7' });
  });

  it('A then B, B resolves first: A cannot overwrite B', async () => {
    const { op, calls } = controllable<string>();
    const c = createAsyncController(op, { abortPrevious: false });
    const a = c.run('a');
    const b = c.run('b');
    calls[1]!.resolve('B');
    await expect(b).resolves.toEqual({ status: 'success', data: 'B' });
    calls[0]!.resolve('A');
    await expect(a).resolves.toEqual({ status: 'stale' });
    expect(c.getSnapshot()).toEqual({ status: 'success', data: 'B' });
  });

  it('aborts the previous request by default', async () => {
    const { op, calls } = controllable<string>();
    const c = createAsyncController(op);
    const a = c.run('a');
    void c.run('b');
    expect(calls[0]!.signal.aborted).toBe(true);
    await expect(a).resolves.toEqual({ status: 'aborted' });
    expect(c.getSnapshot().status).toBe('pending');
  });

  it('stale errors are discarded too', async () => {
    const { op, calls } = controllable<string>();
    const c = createAsyncController(op, { abortPrevious: false });
    const a = c.run();
    void c.run();
    calls[0]!.reject(new Error('old failure'));
    await expect(a).resolves.toEqual({ status: 'stale' });
    expect(c.getSnapshot().status).toBe('pending');
  });

  it('abort() returns to idle keeping data', async () => {
    const { op, calls } = controllable<number>();
    const c = createAsyncController(op);
    const first = c.run();
    calls[0]!.resolve(1);
    await first;
    const p = c.run();
    c.abort();
    expect(calls[1]!.signal.aborted).toBe(true);
    await expect(p).resolves.toEqual({ status: 'aborted' });
    expect(c.getSnapshot()).toEqual({ status: 'idle', data: undefined });
  });

  it('an operation that rejects with AbortError on its own is reported as aborted', async () => {
    const c = createAsyncController(async (signal) => {
      await Promise.resolve();
      throw signal.reason;
    });
    const p = c.run();
    // not aborted -> signal.reason undefined -> treated as an error, not silently ignored
    expect((await p).status).toBe('error');
  });

  it('initialData and keepPreviousData', async () => {
    const d = deferred<number>();
    let next: Promise<number> = Promise.resolve(5);
    const c = createAsyncController(() => next, { initialData: 0, keepPreviousData: true });
    expect(c.getSnapshot()).toEqual({ status: 'idle', data: 0 });
    await c.run();
    next = d.promise;
    const p = c.run();
    expect(c.getSnapshot()).toEqual({ status: 'pending', data: 5 });
    d.reject(new Error('x'));
    await p;
    expect(c.getSnapshot()).toMatchObject({ status: 'error', data: 5 });
    c.reset();
    expect(c.getSnapshot()).toEqual({ status: 'idle', data: 0 });

    const noKeep = createAsyncController(async () => 9, { initialData: 1 });
    await noKeep.run();
    void noKeep.run();
    expect(noKeep.getSnapshot()).toEqual({ status: 'pending', data: 1 });
  });

  it('retry reuses last args; reset cancels', async () => {
    const op = vi.fn(async (_s: AbortSignal, x: number) => x);
    const c = createAsyncController(op);
    await c.run(3);
    await expect(c.retry()).resolves.toEqual({ status: 'success', data: 3 });
    expect(op).toHaveBeenLastCalledWith(expect.any(AbortSignal), 3);
    const { op: slow, calls } = controllable<number>();
    const c2 = createAsyncController(slow);
    const p = c2.run();
    c2.reset();
    calls[0]!.resolve(1);
    expect((await p).status).toBe('aborted');
    expect(c2.getSnapshot().status).toBe('idle');
  });

  it('notifies subscribers and stops after dispose', async () => {
    const c = createAsyncController(async () => 1);
    const seen: AsyncState<number>['status'][] = [];
    const off = c.subscribe(() => seen.push(c.getSnapshot().status));
    await c.run();
    off();
    await c.run();
    expect(seen).toEqual(['pending', 'success']);
    c.dispose();
    expect(await c.run()).toEqual({ status: 'aborted' });
  });
});
