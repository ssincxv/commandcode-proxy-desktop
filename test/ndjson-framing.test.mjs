import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { setup } from './helpers.mjs';
import { installedProxy, targetName } from './tool-image-budget-support.mjs';

function assertFraming(entry) {
  const source = readFileSync(entry, 'utf8');
  const declaration = /^const EMPTY_LINES = [^\n]+\n\s*function createNdjsonFramer\(\) \{[\s\S]*?^\}/m.exec(source);
  assert.ok(declaration, 'Missing createNdjsonFramer declaration');
  const createFramer = runInNewContext(`${declaration[0]}\ncreateNdjsonFramer`, { TextDecoder });
  const inputs = ['', '\n\n', '\uFEFF{"delta":"汉🙂"}\r\n\n{"done":true}', 'a\nb\nc\n']
    .map(text => Buffer.from(text)).concat([Buffer.from([0x61, 0x0a, 0xf0, 0x9f])]);
  for (const bytes of inputs) {
    for (let first = 0; first <= bytes.length; first++) {
      for (let second = first; second <= bytes.length; second++) {
        const framer = createFramer();
        const lines = [];
        for (const [start, end] of [[0, first], [first, second], [second, bytes.length]]) {
          lines.push(...framer.push(bytes.subarray(start, end)));
          const prefix = new TextDecoder().decode(bytes.subarray(0, end), { stream: true });
          const expected = prefix.split('\n');
          expected.pop();
          assert.deepEqual(lines, expected);
        }
        const expected = new TextDecoder().decode(bytes).split('\n');
        if (expected.at(-1) === '') expected.pop();
        lines.push(...framer.finish());
        assert.deepEqual(lines, expected);
        assert.deepEqual([...framer.finish()], []);
      }
    }
  }
}

const dynamicFields = new Set(['id', 'item_id', 'created', 'created_at']);
const normalize = payload => JSON.parse(JSON.stringify(payload, (field, value) =>
  dynamicFields.has(field) ? undefined : value));

async function setupStreamingTail(entry) {
  let wire, split;
  const session = await setup({
    entry, env: { CC_VERSION: '1.96.2', CC_UPSTREAM_RETRY_MAX: '0' },
    async onRequest(req, res) {
      if (req.url !== '/alpha/generate' && req.url !== '/v1/generate') return;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (split !== 0) {
        res.write(wire.subarray(0, split));
        await setImmediate();
      }
      res.end(wire.subarray(split));
    },
  });
  return { ...session, setWire(bytes, boundary) { wire = bytes; split = boundary; } };
}

{
  const entry = installedProxy, variant = targetName;
  test(`property: complete NDJSON records are independent of byte chunk boundaries (${variant})`,
    () => assertFraming(entry));

  test(`property: final NDJSON records do not require a delimiter (${variant})`,
    { timeout: 15000 }, async () => {
      let wire;
      const { proxy, close } = await setup({
        entry, env: { CC_VERSION: '1.96.2', CC_UPSTREAM_RETRY_MAX: '0' },
        async onRequest(req, res) {
          if (req.url !== '/alpha/generate' && req.url !== '/v1/generate') return;
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          const split = wire.indexOf(Buffer.from('汉')) + 1;
          res.write(wire.subarray(0, split));
          await setImmediate();
          res.end(wire.subarray(split));
        },
      });
      try {
        const headers = { Authorization: 'Bearer user_test' };
        const messages = [{ role: 'user', content: 'hello' }];
        const terminal = finishReason => JSON.stringify({ type: 'finish', finishReason,
          totalUsage: { inputTokens: 3, outputTokens: 1 } });
        const cases = [
          [terminal('stop'), 200], [terminal('max_output_tokens'), 200],
          ['{"type":"error","error":{"message":"limited","statusCode":429}}', 429],
          ['{"type":"finish","finishReason":', 502], ['', 502],
        ];
        for (const [route, input] of [
          ['/v1/chat/completions', { messages }], ['/v1/messages', { messages, max_tokens: 100 }],
          ['/v1/responses', { input: 'hello' }],
        ]) {
          for (const [last, status] of cases) {
            const prefix = '{"type":"text-delta","text":"汉🙂"}\n' + last;
            const replies = [];
            for (const ending of ['\n', '', '\r\n']) {
              wire = Buffer.from(prefix + ending);
              const result = await proxy.post(route, { model: 'test', stream: false, ...input }, headers);
              const payload = await result.json();
              assert.equal(result.status, status, `${route}: ${last}, ending=${JSON.stringify(ending)}`);
              replies.push(normalize(payload));
            }
            assert.deepEqual(replies[1], replies[0], route);
            assert.deepEqual(replies[2], replies[0], route);
          }
        }
      } finally {
        await close();
      }
    });

  test(`property: Messages SSE is unchanged by the final delimiter (${variant})`,
    { timeout: 15000 }, async () => {
      const { proxy, close, setWire } = await setupStreamingTail(entry);
      try {
        const text = '汉🙂';
        const prefix = JSON.stringify({ type: 'text-delta', text }) + '\n';
        const usage = { inputTokens: 7, outputTokens: 4 };
        const terminal = (finishReason, type = 'finish') => JSON.stringify({ type, finishReason, totalUsage: usage });
        const cases = [
          [terminal('stop'), 'end_turn'], [terminal('max_output_tokens'), 'max_tokens'],
          [terminal('tool-calls', 'finish-step'), 'tool_use'],
          [terminal('connection-error'), null],
          [terminal('stop') + '\n' + JSON.stringify({ type: 'error', error: { message: '上游限流', statusCode: 429 } }), null],
          ['{"type":"finish","finishReason":', null], ['', null],
        ];
        for (const [last, stopReason] of cases) {
          let baseline;
          for (const ending of ['\n', '\r\n', '']) {
            const body = prefix + last + ending;
            const wire = Buffer.from(body);
            for (const split of [0, wire.indexOf(Buffer.from(text)) + 1, Buffer.byteLength(prefix + last) - 1]) {
              setWire(wire, split);
              const response = await proxy.post('/v1/messages', {
                model: 'test', max_tokens: 100, stream: true, messages: [{ role: 'user', content: 'hello' }],
              }, { 'x-api-key': 'user_test' });
              const label = `${last}, ending=${JSON.stringify(ending)}, split=${split}`;
              assert.equal(response.status, 200, label);
              assert.match(response.headers.get('content-type'), /^text\/event-stream\b/);
              const events = (await response.text()).trimEnd().split('\n\n').map(frame => {
                const [name, data] = frame.split('\n');
                const payload = JSON.parse(data.slice('data: '.length));
                assert.equal(name, `event: ${payload.type}`, label);
                return payload.type === 'message_start' ? normalize(payload) : payload;
              });
              assert.equal(events[0].type, 'message_start', label);
              assert.deepEqual(events.filter(event => event.delta?.type === 'text_delta').map(event => event.delta.text), [text], label);
              const stops = events.filter(event => event.type === 'message_stop');
              const errors = events.filter(event => event.type === 'error');
              const deltas = events.filter(event => event.type === 'message_delta');
              if (stopReason) {
                assert.equal(errors.length, 0, label);
                assert.equal(stops.length, 1, label);
                assert.equal(events.at(-1).type, 'message_stop', label);
                assert.equal(deltas.length, 1, label);
                assert.equal(deltas[0].delta.stop_reason, stopReason, label);
                assert.equal(deltas[0].usage.input_tokens, usage.inputTokens, label);
                assert.equal(deltas[0].usage.output_tokens, usage.outputTokens, label);
              } else {
                assert.equal(errors.length, 1, label);
                assert.equal(stops.length, 0, label);
                assert.equal(deltas.length, 0, label);
              }
              baseline ??= events;
              assert.deepEqual(events, baseline, label);
            }
          }
        }
      } finally {
        await close();
      }
    });

  for (const [protocol, route, input] of [
    ['Chat', '/v1/chat/completions', { messages: [{ role: 'user', content: 'hello' }] }],
    ['Responses', '/v1/responses', { input: 'hello' }],
  ]) {
    test(`property: ${protocol} SSE is unchanged by the final delimiter (${variant})`,
      { timeout: 15000 }, async () => {
        const { proxy, close, setWire } = await setupStreamingTail(entry);
        try {
          const chat = protocol === 'Chat';
          const text = '汉🙂';
          const prefix = JSON.stringify({ type: 'text-delta', text }) + '\n';
          const finish = finishReason => JSON.stringify({ type: 'finish', finishReason,
            totalUsage: { inputTokens: 7, outputTokens: 4 } });
          const fixtures = [
            { data: prefix + finish('stop'), outcome: 'stop' },
            { data: prefix + finish('max_output_tokens'), outcome: 'length' },
            { data: prefix + '{"type":"finish","finishReason":', outcome: 'failed' },
            { data: prefix.trimEnd(), outcome: 'failed' },
            { data: prefix + JSON.stringify({ type: 'error', error: { message: '上游限流', statusCode: 429 } }), outcome: 'failed' },
            { data: prefix + finish('stop'), trailingBytes: [0xf0, 0x9f], outcome: 'failed' },
          ];
          if (chat) fixtures.unshift({ data: finish('stop'), outcome: 'stop', expectedText: '' });
          for (const { data, outcome, trailingBytes = [], expectedText = text } of fixtures) {
            let baseline;
            const recordBytes = Buffer.concat([Buffer.from(data), Buffer.from(trailingBytes)]);
            for (const ending of ['\n', '\r\n', '']) {
              const wire = Buffer.concat([recordBytes, Buffer.from(ending)]);
              for (const split of new Set([0, wire.indexOf(Buffer.from(text)) + 1, recordBytes.length - 1])) {
                setWire(wire, split);
                const label = `${protocol}: ${data}, bytes=${trailingBytes}, ending=${JSON.stringify(ending)}, split=${split}`;
                const response = await proxy.post(route, { model: 'test', stream: true, ...input },
                  { Authorization: 'Bearer user_test' });
                assert.equal(response.status, 200, label);
                assert.equal(response.headers.get('content-type'), 'text/event-stream', label);
                assert.equal(response.headers.get('cache-control'), 'no-cache', label);
                const events = (await response.text()).trimEnd().split('\n\n').filter(frame => !frame.startsWith(':')).map(frame => {
                  const lines = frame.split('\n');
                  const value = lines.at(-1).slice('data: '.length);
                  if (chat && value === '[DONE]') return value;
                  const event = normalize(JSON.parse(value));
                  if (!chat) assert.equal(lines[0], `event: ${event.type}`, label);
                  return event;
                });
                if (chat) {
                  assert.equal(events.map(event => event.choices?.[0]?.delta?.content ?? '').join(''), expectedText, label);
                  assert.equal(events.filter(event => event === '[DONE]').length, outcome === 'failed' ? 0 : 1, label);
                  if (outcome === 'failed') assert.ok(events.at(-1).error, label);
                  else {
                    assert.equal(events.at(-1), '[DONE]', label);
                    const terminal = events.at(-2);
                    assert.equal(terminal.choices[0].finish_reason, outcome, label);
                    assert.equal(terminal.usage.prompt_tokens, 7, label);
                    assert.equal(terminal.usage.completion_tokens, 4, label);
                  }
                } else {
                  const expected = { stop: 'completed', length: 'incomplete', failed: 'failed' }[outcome];
                  const terminal = events.at(-1);
                  assert.equal(terminal.type, `response.${expected}`, label);
                  assert.equal(terminal.response.status, expected, label);
                  assert.equal(events.filter(event => /^response\.(completed|incomplete|failed)$/.test(event.type)).length, 1, label);
                  assert.equal(events.filter(event => event.type === 'response.output_text.delta').map(event => event.delta).join(''), text, label);
                  if (expected !== 'failed') {
                    assert.equal(terminal.response.usage.input_tokens, 7, label);
                    assert.equal(terminal.response.usage.output_tokens, 4, label);
                  }
                }
                baseline ??= events;
                assert.deepEqual(events, baseline, label);
              }
            }
          }
        } finally {
          await close();
        }
      });
  }
}
