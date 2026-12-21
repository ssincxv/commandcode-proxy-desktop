import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadIdleWatchdog } from './idle-watchdog-support.mjs';
import { installedProxy, targetName } from './tool-image-budget-support.mjs';

function fakeTimer() {
  let callback, original;
  const calls = { created: 0, refreshed: 0, cleared: 0 };
  const timer = { refresh() { calls.refreshed++; callback = original; } };
  return {
    calls,
    globals: {
      setTimeout(handler, delay) {
        assert.equal(delay, 10);
        callback = original = handler;
        calls.created++;
        return timer;
      },
      clearTimeout(handle) {
        assert.equal(handle, timer);
        calls.cleared++;
        callback = undefined;
      },
    },
    fire() {
      const handler = callback;
      callback = undefined;
      handler?.();
    },
  };
}

{
  const entry = installedProxy, label = targetName;
  test(`property: completed reads do not accumulate watchdog reactions (${label})`,
    async () => {
      for (const length of [0, 1, 5, 2000]) {
        const timer = fakeTimer();
        let outstanding = 0;
        class ObservedPromise extends Promise {
          static get [Symbol.species]() { return Promise; }
          then(onValue, onError) {
            outstanding++;
            return super.then(value => {
              outstanding--;
              return onValue ? onValue(value) : value;
            }, error => {
              outstanding--;
              if (onError) return onError(error);
              throw error;
            });
          }
        }
        const create = loadIdleWatchdog(entry, { ...timer.globals, Promise: ObservedPromise });
        const watchdog = create(10);
        try {
          for (let index = 0; index < length; index++) {
            const value = { done: index === length - 1 };
            const reader = { read: () => ObservedPromise.resolve(value) };
            const result = watchdog.read ? watchdog.read(reader) : ObservedPromise.race([reader.read(), watchdog.arm()]);
            assert.equal(await result, value);
            assert.equal(outstanding, 0, `completed reads: ${index + 1}`);
          }
          assert.deepEqual(timer.calls, { created: 1, refreshed: length, cleared: 0 });
        } finally {
          watchdog.dispose();
        }
        assert.equal(timer.calls.cleared, 1);
      }
    });

  test(`property: watchdog preserves read, error, and timeout ordering (${label})`,
    async () => {
      for (const outcome of ['data', 'eof', 'error', 'stall']) {
        const timer = fakeTimer();
        const create = loadIdleWatchdog(entry, timer.globals);
        const watchdog = create(10);
        const upstream = Promise.withResolvers();
        const result = watchdog.read({ read: () => upstream.promise });
        const failure = new Error('upstream failed');
        try {
          if (outcome === 'stall') {
            timer.fire();
            await assert.rejects(result, { message: 'STREAM_IDLE_TIMEOUT' });
            upstream.reject(failure);
          } else if (outcome === 'error') {
            upstream.reject(failure);
            await assert.rejects(result, error => error === failure);
          } else {
            const value = { done: outcome === 'eof' };
            upstream.resolve(value);
            assert.equal(await result, value);
          }
          timer.fire();
          const ready = { done: false };
          assert.equal(await watchdog.read({ read: () => Promise.resolve(ready) }), ready);
          const pending = Promise.withResolvers();
          const next = watchdog.read({ read: () => pending.promise });
          await Promise.resolve();
          timer.fire();
          await assert.rejects(next, { message: 'STREAM_IDLE_TIMEOUT' });
          pending.resolve({ done: true });
        } finally {
          watchdog.dispose();
        }
        assert.equal(timer.calls.cleared, 1);
      }
    });
}
