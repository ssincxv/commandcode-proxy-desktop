import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.mjs';
import { measureSpeed } from '../desktop/main/speed-test.mjs';

const headers = { Authorization: 'Bearer user_test' };
const usage = { inputTokens: 100, outputTokens: 4 };
const delta = { type: 'text-delta', text: 'hello' };
const finish = (finishReason, type = 'finish') => ({ type, finishReason, usage });
const routes = ['chat/completions', 'messages', 'responses'];
const request = (route, stream) => ({ model: 'test', stream, ...(route === 'responses'
  ? { input: 'hi' } : { max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] }) });
const frames = body => body.split('\n').filter(line => line.startsWith('data: ') && !line.includes('[DONE]'))
  .map(line => JSON.parse(line.slice(6)));

function property(name, check) {
  test('property: ' + name, async context => {
    let wire;
    const session = await setup({ env: { CC_UPSTREAM_RETRY_MAX: '0' }, onRequest(req, res) {
      if (req.url.endsWith('/generate')) res.end(wire);
    } });
    context.after(session.close);
    const send = async (route, stream, records, body = request(route, stream)) => {
      wire = records.map(record => typeof record === 'string' ? record : JSON.stringify(record)).join('\n');
      return session.proxy.post('/v1/' + route, body, headers);
    };
    await check(send, session.mock);
  });
}

property('last finish wins over steps and produces one Chat terminal', async send => {
  for (const step of ['stop', 'max_tokens', 'network-error']) {
    for (const reason of ['network-error', 'max_output_tokens', 'stop', null]) {
      const records = [delta, finish(step, 'finish-step')];
      if (reason) records.push(finish(reason), finish(reason));
      const expected = reason ?? step;
      const response = await send(routes[0], true, records);
      const body = await response.text();
      const terminals = frames(body).filter(event => event.choices?.[0].finish_reason);
      const speed = measureSpeed({ model: 'test', apiKey: 'user_test', fetchImpl: async () => new Response(body) });
      if (expected === 'network-error') {
        await assert.rejects(speed);
        assert.equal(terminals.length, 0);
        assert.doesNotMatch(body, /\[DONE\]/);
      } else {
        assert.equal((await speed).tokens, 4);
        assert.deepEqual(terminals.map(event => event.choices[0].finish_reason), [expected === 'stop' ? 'stop' : 'length']);
      }
    }
  }
});

property('corrupt records and abort cannot be hidden by a later success', async (send, mock) => {
  for (const route of routes) for (const stream of [false, true]) {
    for (const bad of ['{"type":"text-delta"', 'null', { type: 'abort' }, { type: 'error', error: { statusCode: 429, message: 'limited' } }]) {
      const before = mock.generateCount();
      const response = await send(route, stream, [delta, finish('stop'), bad, delta, finish('stop')]);
      const body = await response.text();
      if (stream) {
        assert.match(body, /"error"|response.failed/);
        assert.doesNotMatch(body, /\[DONE\]|message_stop|response.completed|"finish_reason":"stop"/);
      } else assert.equal(response.status, bad.type === 'error' ? 429 : 502, body);
      assert.equal(mock.generateCount(), before + 1);
    }
  }
});

property('successful usage variants survive framing and cache totals balance', async send => {
  for (const route of routes) for (const stream of [false, true]) {
    for (const read of [0, 20, 80]) {
      const terminal = finish('stop', read ? 'finish-step' : 'finish');
      terminal.usage = { ...usage, inputTokenDetails: { cacheReadTokens: read, cacheWriteTokens: 5 } };
      const response = await send(route, stream, [':ping', '', delta, { type: 'future' }, terminal, '[DONE]']);
      assert.equal(response.status, 200);
      const result = stream ? frames(await response.text()) : [await response.json()];
      const stats = result.findLast(event => event.usage || event.response?.usage);
      assert.ok(stats);
      if (route === 'messages') {
        const tokens = stats.usage;
        assert.deepEqual([tokens.input_tokens, tokens.cache_read_input_tokens ?? 0, tokens.cache_creation_input_tokens], [95-read, read, 5]);
      }
    }
  }
});

property('Responses preserves adjacent assistant messages and ordered images on wire', async (send, mock) => {
  for (const count of [2, 3, 5]) {
    const assistants = Array.from({ length: count }, (_, index) => ({ role: 'assistant', content: 'reply' + index }));
    const parts = assistants.flatMap(({ content }, index) => [{ type: 'input_text', text: content },
      { type: 'input_image', image_url: 'data:image/png;base64,' + Buffer.from([index]).toString('base64') }]);
    const input = [{ role: 'user', content: 'first' }, ...assistants, { role: 'user', content: parts }];
    const result = await send('responses', false, [delta, finish('stop')], { input, model: 'test' });
    assert.equal(result.status, 200);
    await result.json();
    const messages = mock.lastGenerate().body.params.messages;
    assert.deepEqual(messages.filter(message => message.role === 'assistant').flatMap(message => message.content).map(part => part.text ?? part), assistants.map(item => item.content));
    assert.deepEqual(messages.at(-1).content.map(part => part.text ?? part.image), parts.map(part => part.text ?? part.image_url));
  }
});

property('Responses failure before content takes precedence over zero usage', async send => {
  for (const stream of [true, false]) {
    for (const records of [[], [{ type: 'abort' }], [{ type: 'finish', finishReason: 'network-error' }]]) {
      const response = await send('responses', stream, records);
      if (stream) {
        assert.equal(response.status, 200);
        assert.match(await response.text(), /response.failed/);
      } else {
        assert.equal(response.status, 502);
        assert.equal((await response.json()).error.type, 'upstream_error');
      }
    }
  }
});

property('terminal-only usage and text without usage work in all protocols',async send=>{
  for(const route of routes) for(const stream of [false,true]) {
    for(const records of [[finish('stop')],[delta,{type:'finish',finishReason:'stop'}]]){
      const response=await send(route,stream,records);
      const body=await response.text();
      assert.equal(response.status,200,route+body);
      assert.match(body,stream?/\[DONE\]|event: message_stop|event: response.completed/:/"finish_reason":"stop"|"stop_reason":"end_turn"|"status":"completed"/);
    }
  }
});

test('property: default retries stop after the first visible byte',async context=>{
  const session=await setup({env:{CC_UPSTREAM_RETRY_MAX:'',CC_UPSTREAM_RETRY_BASE_MS:'5'},
    ndjson:[delta,finish('stop','finish-step'),finish('network-error')].map(record=>JSON.stringify(record))});
  context.after(session.close);
  for(const route of routes) for(const stream of [true,false]){
    const before=session.mock.generateCount();
    const response=await session.proxy.post('/v1/'+route,request(route,stream),headers);
    const body=await response.text();
    assert.equal(session.mock.generateCount()-before,stream?1:3,route);
    assert.doesNotMatch(body,/\[DONE\]|message_stop|response.completed/);
    if(!stream)assert.equal(response.status,502);
  }
});
