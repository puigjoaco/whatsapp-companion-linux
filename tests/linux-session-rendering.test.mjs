import { runInNewContext } from 'node:vm';
import { afterEach, expect, test, vi } from 'vitest';
import { sampleRendering } from '../linux/session/rendering.mjs';

afterEach(() => vi.useRealTimers());

test.each([[0, 0], [0, 5000], [2, 2000]])('reports %i callbacks and %i ms of animation independently', async (count, progress) => {
  vi.useFakeTimers();
  const timeline = { currentTime: 0 };
  const animation = { timeline, playState: 'running', playbackRate: 1, currentTime: 0 };
  const other = { ...animation };
  const getAnimations = vi.fn().mockReturnValueOnce([animation, other])
    .mockReturnValueOnce([{ ...other, currentTime: 50 }, animation]);
  const cancelAnimationFrame = vi.fn();
  let pending = 0;
  const send = vi.fn(async (method, params) => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'top' } } };
    if (method === 'Page.createIsolatedWorld') {
      expect(params.frameId).toBe('top');
      return { executionContextId: 42 };
    }
    expect(method).toBe('Runtime.evaluate');
    expect(params).toMatchObject({ contextId: 42, awaitPromise: true, returnByValue: true });
    setTimeout(() => { timeline.currentTime = animation.currentTime = progress; }, 2500);
    const value = await runInNewContext(params.expression, {
      innerWidth: 1, innerHeight: 1, document: { timeline, getAnimations }, performance, setTimeout, cancelAnimationFrame,
      requestAnimationFrame(callback) {
        if (++pending <= count) setTimeout(callback, 1000);
        return pending;
      }
    });
    return { result: { value } };
  });
  const sample = sampleRendering({ send });
  await vi.advanceTimersByTimeAsync(5000);
  expect(await sample).toEqual({
    width: 1, height: 1, frames: count, elapsedMs: 5000, lastFrameAgeMs: count ? 3000 : null, timelineMs: progress,
    compared: 1, changed: progress ? 1 : 0
  });
  expect(cancelAnimationFrame).toHaveBeenCalledWith(count + 1);
  expect(send).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

test('never evaluates in the default world if isolation fails', async () => {
  const send = vi.fn().mockResolvedValueOnce({ frameTree: { frame: { id: 'top' } } }).mockResolvedValueOnce({});
  await expect(sampleRendering({ send })).rejects.toThrow('Missing isolated world');
  expect(send).toHaveBeenCalledTimes(2);
});

test('a hung CDP command is inconclusive and never retried', async () => {
  vi.useFakeTimers();
  const send = vi.fn(() => new Promise(() => {}));
  const result = expect(sampleRendering({ send })).rejects.toThrow('timed out');
  await vi.advanceTimersByTimeAsync(8000);
  await result;
  expect(send).toHaveBeenCalledTimes(1);
});
