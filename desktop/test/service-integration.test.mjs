import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ConfigStore } from '../main/config-store.mjs';
import { Service } from '../main/service.mjs';
import { allocPort, startMockUpstream, closeServer } from '../../test/helpers.mjs';

test('property: failed changes preserve a real service, stored settings and health ownership',async context=>{
  process.env.CC_VERSION_REFRESH_MS='0';
  const userData=await mkdtemp(join(tmpdir(),'cc-service-'));
  const store=new ConfigStore({userDataPath:userData});
  const service=new Service({store,userData,entry:resolve(process.env.CC_TEST_PROXY_ENTRY || 'proxy.mjs'),executable:process.execPath});
  const other=http.createServer((request,response)=>response.end('OK'));
  const upstream=await startMockUpstream();
  context.after(async()=>{
    await service.stop();
    await closeServer(other);
    await upstream.close();
    await rm(userData,{recursive:true,force:true});
  });
  await new Promise(resolve=>other.listen(0,'127.0.0.1',resolve));
  await store.load();
  await store.update({port:await allocPort(),apiKey:'user_test',useProviderModels:false});
  const original=store.raw();
  await service.start({...original,apiBase:'http://127.0.0.1:'+upstream.port});
  assert.equal(await service.health(),true);
  assert.match(await service.testConnection(),/连接成功/);
  assert.equal((await service.speedTest('test')).tokens,3);
  assert.equal(upstream.generateCount(),2);
  const otherPort=other.address().port;
  assert.equal(await service.probe(otherPort,service.manager.child.pid),false);
  for(const fault of ['occupied','startup','callback','write']){
    const pid=service.manager.child.pid;
    const port=fault==='occupied'?otherPort:await allocPort();
    const start=service.start.bind(service);
    const update=store.update.bind(store);
    if(fault==='startup')service.start=async config=>{
      if(config.port===port)throw new Error('startup failure');
      return start(config);
    };
    if(fault==='write')store.update=async()=>{throw new Error('write failure');};
    let calls=0;
    await assert.rejects(service.run('saveSettings',{port},()=>{calls++;throw new Error('callback failure');}),/已被占用|failure/);
    assert.equal(calls,Number(fault==='callback'));
    service.start=start;
    store.update=update;
    if(fault==='occupied')assert.equal(service.manager.child.pid,pid);
    assert.deepEqual(store.raw(),original);
    assert.deepEqual(JSON.parse(await readFile(store.filePath,'utf8')),original);
    assert.equal(await service.health(),true);
  }
  await service.stop();
  await store.update({port:otherPort});
  assert.equal(await service.health(),false);
});
