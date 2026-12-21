import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.mjs';
import { installedProxy, targetName } from './tool-image-budget-support.mjs';

{
  const entry = installedProxy;
  test(`property: invalid request containers are rejected before upstream (${targetName})`,
    async () => {
    const { mock, proxy, close } = await setup({ entry, env: { CC_VERSION: '1.96.2' } });
    try {
      const headers = { Authorization: 'Bearer user_test' };
      for (const route of ['/v1/chat/completions', '/v1/messages', '/v1/responses']) {
        const common = [null, [], [1], 0, 1, false, true, '', 'text'];
        const cases = route === '/v1/responses' ? [
          ...common, ...[undefined, [], null, [null]].map(input => ({ instructions: 'only', input })),
          ...[null, {}, '', ' ', 1].map(image_url => ({ input: [{ role: 'user', content: [
            { type: 'input_image', image_url }, { type: 'input_image', image_url: 'data:image/png;base64,AA==' },
          ] }] })),
          ...['system', 'assistant', 'developer'].map(role => ({ input: [{ role, content: [
            { type: 'input_image', image_url: 'data:image/png;base64,AA==' },
          ] }] })),
        ] : [
          ...[null, 1, true, [], {}, 'text'].map(item => ({ messages: [{ role: 'user', content: 'ok' }, item] })),
          ...common, {}, ...[null, [], 'hello', {}, 1, false].map(messages => ({ messages })),
        ];
        for (const body of cases) {
          const response = await proxy.post(route, JSON.stringify(body), headers);
          const label = `${route}: ${JSON.stringify(body)}`;
          assert.equal(response.status, 400, label);
          assert.equal((await response.json()).error.type, 'invalid_request_error', label);
        }
      }
      assert.equal(mock.seen.length, 0);
    } finally {
      await close();
    }
  });
}
