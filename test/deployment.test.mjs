import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startMockUpstream, startProxy } from './helpers.mjs';

test('property: container listener, exposed port and health probes agree',()=>{
  const docker=readFileSync(new URL('../Dockerfile',import.meta.url),'utf8');
  const compose=readFileSync(new URL('../docker-compose.yml',import.meta.url),'utf8');
  const port=docker.match(/^ENV PORT=(\d+)$/m)[1];
  assert.equal(docker.match(/^EXPOSE (\d+)$/m)[1],port);
  assert.equal(compose.match(/PORT: "(\d+)"/)[1],port);
  for(const config of [docker,compose])assert.equal(config.match(/127\.0\.0\.1:(\d+)\/health/)[1],port);
});

test('property: only known generation routes count and version refresh is opt-in during tests',async context=>{
  const mock=await startMockUpstream();
  context.after(mock.close);
  const base='http://127.0.0.1:'+mock.port;
  for(const [route,count] of [['/alpha/generate',1],['/unknown',1],['/v1/generate',2]]){
    const result=await fetch(base+route,{method:'POST',body:JSON.stringify({route})});
    await result.text();
    assert.equal(result.status,route==='/unknown'?404:200);
    assert.equal(mock.generateCount(),count);
    if(result.ok)assert.equal(mock.lastGenerate().body.route,route);
  }
  const proxy=await startProxy({upstreamPort:mock.port,env:{CC_VERSION_URL:base+'/version',CC_VERSION:''}});
  try {
    const health=await proxy.get('/health');
    assert.equal(await health.text(),'OK');
    assert.ok(!mock.seen.some(request=>request.url==='/version'));
  } finally {await proxy.kill();}
});
