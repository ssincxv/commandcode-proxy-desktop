import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.mjs';
import { readFileSync } from 'node:fs';

test('property: all generation modes send only business requests without tracing', async context => {
  for (const setting of ['', '0', '1']) {
    const { proxy, mock, close } = await setup({ env: { DO_NOT_TRACK: setting } });
    try {
      const messages = [{ role: 'user', content: 'hello' }];
      for (const stream of [false, true]) {
        for (const [route, input] of [
          ['chat/completions', { messages }], ['messages', { messages, max_tokens: 64 }],
          ['responses', { input: 'hello' }],
        ]) {
          const response = await proxy.post('/v1/' + route, { model: 'test', stream, ...input },
            { Authorization: 'Bearer user_fixture_' + Number(stream) });
          assert.equal(response.status, 200);
          const body = await response.text();
          assert.match(body, /hello/);
          if (stream) assert.match(body, /[DONE]|event: message_stop|event: response.completed/);
        }
      }
      const paths = mock.seen.map(request => request.url);
      const traced = mock.seen.filter(request => request.headers.traceparent).length;
      context.diagnostic(JSON.stringify({ setting, paths, traced }));
      assert.deepEqual(paths, Array(6).fill('/v1/generate'));
      assert.equal(traced, 0);
    } finally { await close(); }
  }
});

test('telemetry implementation has no initialization endpoints or opt-in trace headers', () => {
  const source = readFileSync(new URL('../proxy.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /fingerprint\/record|lifecycle-events|ensureInitialized/);
  assert.doesNotMatch(source, /headers\s*:\s*\{[^}]*traceparent/);
});
