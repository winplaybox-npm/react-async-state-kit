// @vitest-environment jsdom
import { StrictMode, act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { matchAsync, useAsync, type UseAsyncResult } from '../src/index.js';
import { controllable } from './deferred.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
});

function mount(node: React.ReactNode) {
  const el = document.createElement('div');
  root = createRoot(el);
  act(() => root!.render(node));
  return el;
}

type Api = UseAsyncResult<string, [string], unknown>;

function Probe({ op, onApi, immediate, deps }: { op: (s: AbortSignal, q: string) => Promise<string>; onApi: (a: Api) => void; immediate?: boolean; deps?: unknown[] }) {
  const api = useAsync(op, { immediate: immediate ?? false, deps: deps ?? [] });
  useEffect(() => {
    onApi(api);
  });
  return (
    <output>
      {matchAsync(api.state, {
        idle: () => 'idle',
        pending: () => 'loading',
        success: (d) => `ok:${d}`,
        error: (e) => `err:${(e as Error).message}`,
      })}
    </output>
  );
}

describe('useAsync', () => {
  it('runs, keeps stable callbacks and ignores stale responses', async () => {
    const { op, calls } = controllable<string>();
    const apis: Api[] = [];
    const el = mount(<Probe op={op as never} onApi={(a) => apis.push(a)} />);
    expect(el.textContent).toBe('idle');
    act(() => void apis.at(-1)!.run('a'));
    act(() => void apis.at(-1)!.run('b'));
    expect(el.textContent).toBe('loading');
    await act(async () => calls[1]!.resolve('B'));
    expect(el.textContent).toBe('ok:B');
    await act(async () => calls[0]!.resolve('A'));
    expect(el.textContent).toBe('ok:B');
    expect(new Set(apis.map((a) => a.run)).size).toBe(1);
    expect(new Set(apis.map((a) => a.retry)).size).toBe(1);
    expect(new Set(apis.map((a) => a.reset)).size).toBe(1);
  });

  it('shows errors, retries and resets', async () => {
    let fail = true;
    const op = async (_s: AbortSignal, q: string) => {
      if (fail) throw new Error('down');
      return q.toUpperCase();
    };
    let api!: Api;
    const el = mount(<Probe op={op} onApi={(a) => (api = a)} />);
    await act(async () => void (await api.run('x')));
    expect(el.textContent).toBe('err:down');
    fail = false;
    await act(async () => void (await api.retry()));
    expect(el.textContent).toBe('ok:X');
    act(() => api.reset());
    expect(el.textContent).toBe('idle');
  });

  it('aborts in-flight work on unmount and never updates afterwards', async () => {
    const { op, calls } = controllable<string>();
    let api!: Api;
    mount(<Probe op={op as never} onApi={(a) => (api = a)} />);
    let outcome: unknown;
    act(() => void api.run('a').then((o) => (outcome = o)));
    act(() => root!.unmount());
    root = undefined;
    expect(calls[0]!.signal.aborted).toBe(true);
    await act(async () => calls[0]!.resolve('late'));
    expect(outcome).toEqual({ status: 'aborted' });
  });

  it('immediate mode works under StrictMode (double effects) and re-runs on deps', async () => {
    const { op, calls } = controllable<string>();
    const el = document.createElement('div');
    root = createRoot(el);
    act(() => root!.render(<StrictMode><Probe op={op as never} onApi={() => {}} immediate deps={[1]} /></StrictMode>));
    expect(calls.length).toBe(2);
    expect(calls[0]!.signal.aborted).toBe(true);
    await act(async () => calls[1]!.resolve('first'));
    expect(el.textContent).toBe('ok:first');
    act(() => root!.render(<StrictMode><Probe op={op as never} onApi={() => {}} immediate deps={[2]} /></StrictMode>));
    expect(el.textContent).toBe('loading');
    await act(async () => calls.at(-1)!.resolve('second'));
    expect(el.textContent).toBe('ok:second');
  });

  it('uses the latest operation without changing identity', async () => {
    let api!: Api;
    const el = mount(<Probe op={async () => 'one'} onApi={(a) => (api = a)} />);
    act(() => root!.render(<Probe op={async () => 'two'} onApi={(a) => (api = a)} />));
    await act(async () => void (await api.run('')));
    expect(el.textContent).toBe('ok:two');
  });
});
