import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.mjs';
import { imageTrimmer, installedProxy, toolImage } from './tool-image-budget-support.mjs';


test('property: pinned versions boot and propagate to the generate request', async () => {
  for (const version of ['1.53.1', '1.96.2', '2.0.0-rc.3+test']) {
    const { proxy, mock, close } = await setup({ entry: installedProxy, env: { CC_VERSION: ` ${version} ` } });
    try {
      const health = await proxy.get('/health');
      assert.equal(health.status, 200);
      await health.text();
      const result = await proxy.post('/v1/chat/completions', {
        model: 'test', messages: [{ role: 'user', content: 'hello' }],
      }, { Authorization: 'Bearer user_test' });
      assert.equal(result.status, 200);
      await result.json();
      const generation = mock.seen.filter(request => request.url === '/v1/generate');
      assert.equal(generation.length, 1);
      assert.equal(generation[0].headers['x-command-code-version'], version);
    } finally {
      await close();
    }
  }
});

function* lengthsOf(size) {
  if (size === 0) { yield []; return; }
  for (const prefix of lengthsOf(size - 1)) {
    for (const length of [0, 1, 2, 4]) yield [...prefix, length];
  }
}

test('property: tool image trimming matches the newest-first budget model', () => {
  for (const budget of [0, 1, 2, 3, 4, 7]) {
    const logs = [];
    const trim = imageTrimmer(installedProxy, budget, (...args) => logs.push(args));
    for (let size = 0; size <= 4; size++) {
      for (const lengths of lengthsOf(size)) {
        const kept = new Set();
        let remaining = budget;
        for (const [index, length] of [...lengths.entries()].reverse()) {
          if (budget === 0 || index === size - 1 || length <= remaining) {
            kept.add(index);
            remaining -= length;
          }
        }
        const parts = lengths.map((length, index) => toolImage(String(index).repeat(length)));
        for (let split = 0; split <= size; split++) {
          const text = { type: 'text', text: 'unrelated part' };
          const messages = [
            { content: [...parts.slice(0, split), text] }, { content: 'unrelated message' },
            { content: parts.slice(split) },
          ];
          logs.length = 0;
          trim(messages);
          assert.equal(messages[1].content, 'unrelated message');
          assert.equal(messages[0].content[split], text);
          const output = [...messages[0].content.slice(0, split), ...messages[2].content];
          assert.equal(output.length, size);
          for (const [index, part] of output.entries()) {
            if (kept.has(index)) assert.equal(part, parts[index]);
            else assert.equal(part.text, '[older tool screenshot omitted: image budget exceeded]');
          }
          if (kept.size === size) assert.equal(logs.length, 0);
          else {
            const keptBytes = budget - remaining;
            const totalBytes = lengths.reduce((sum, length) => sum + length, 0);
            assert.equal(logs.length, 1);
            assert.deepEqual({ ...logs[0][2] }, {
              total: size, kept: kept.size, dropped: size - kept.size, keptBytes,
              droppedBytes: totalBytes - keptBytes, budgetBytes: budget,
            });
          }
        }
      }
    }
  }
});

test('Responses keeps ordered tool results and serializes image placeholders', async () => {
  const { proxy, mock, close } = await setup({ entry: installedProxy,
    env: { CC_VERSION: '1.96.2', CC_MAX_TOOL_IMAGE_MB: '0.00003' } });
  try {
    const images = ['AA==', 'AQ==', 'Ag=='].map(data => `data:image/png;base64,${data}`);
    const ids = ['call_first', 'call_second', 'call_third'];
    const result = await proxy.post('/v1/responses', {
      model: 'test', input: [
        ...ids.map(call_id => ({ type: 'function_call', call_id, name: 'screenshot', arguments: '{}' })),
        ...ids.map((call_id, index) => ({ type: 'function_call_output', call_id,
          output: [{ type: 'input_image', image_url: images[index] }] })),
      ],
    }, { Authorization: 'Bearer user_test' });
    assert.equal(result.status, 200);
    await result.json();
    const wire = mock.seen.find(request => request.url === '/v1/generate');
    const messages = JSON.parse(wire.raw).params.messages;
    assert.deepEqual(messages.filter(message => message.role === 'tool').flatMap(message => message.content)
      .map(part => part.toolCallId), ids);
    assert.deepEqual(messages.at(-1).content, [
      { type: 'text', text: '[images returned by tool calls]' },
      ...Array.from({ length: 2 }, () => ({ type: 'text', text: '[older tool screenshot omitted: image budget exceeded]' })),
      { type: 'image', image: images.at(-1), mimeType: 'image/png' },
    ]);
  } finally {
    await close();
  }
});
