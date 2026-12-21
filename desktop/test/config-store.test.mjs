import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConfigStore, defaults } from '../main/config-store.mjs';
test('settings validate, persist, and never return the stored key to renderer', async () => {
 const dir=await mkdtemp(path.join(tmpdir(),'cc-settings-'));
 try {
 const store=new ConfigStore({userDataPath:dir}); await store.load();
 await store.update({apiKey:'user_testsecret',port:3065});
 assert.equal(store.publicData().apiKey, undefined);
 assert.equal(store.publicData().hasApiKey,true);
 await assert.rejects(()=>store.update({port:0}));
 assert.equal(store.raw().port,3065);
 await store.update({logLevel:'debug'});
 const next=new ConfigStore({userDataPath:dir}); await next.load();
 assert.equal(next.raw().apiKey,'user_testsecret');
 assert.equal(next.raw().port,3065);
 } finally {await rm(dir,{recursive:true,force:true});}
});

function* permutations(items) {
 if (!items.length) yield [];
 for (const [index, item] of items.entries()) {
  for (const tail of permutations(items.filter((_, other) => index !== other))) yield [item, ...tail];
 }
}

test('property: concurrent settings reduce in invocation order and invalid patches are no-ops', async t => {
 const dir=await mkdtemp(path.join(tmpdir(),'cc-settings-'));
 t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}));
 const store=new ConfigStore({userDataPath:dir}); await store.load();
 const actions=[[{port:3065},true],[{port:3066},true],[{logLevel:'debug'},true],
  [{port:0,logLevel:'error'},false],[{toString:'not a setting'},false]];
 for(const order of permutations(actions)) {
  await store.update(defaults);
  const expected={...defaults};
  const results=await Promise.allSettled(order.map(([patch])=>store.update(patch)));
  for(const [index,[patch,valid]] of order.entries()) {
   assert.equal(results[index].status,valid?'fulfilled':'rejected');
   if(valid) {
    Object.assign(expected,patch);
    const {apiKey,...publicFields}=expected;
    assert.deepEqual(results[index].value,{...publicFields,hasApiKey:Boolean(apiKey)});
   }
  }
  assert.deepEqual(store.raw(),expected);
  assert.deepEqual(JSON.parse(await readFile(store.filePath,'utf8')),expected);
 }
});

test('property: invalid credentials cannot replace any committed key', async t => {
 const dir=await mkdtemp(path.join(tmpdir(),'cc-settings-'));
 t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}));
 const store=new ConfigStore({userDataPath:dir}); await store.load();
 for(const prior of ['', 'user_a', 'user_A-0_']) {
  const saved=await store.update({apiKey:prior});
  assert.equal(saved.hasApiKey,Boolean(prior));
  assert.equal(Object.hasOwn(saved,'apiKey'),false);
  for(const apiKey of [null,undefined,false,true,0,1,[],['user_test'],{},'user_','prefix','user_a b']) {
   await assert.rejects(store.update({apiKey}),/API Key/);
   assert.equal(store.raw().apiKey,prior);
  }
  assert.equal(JSON.parse(await readFile(store.filePath,'utf8')).apiKey,prior);
 }
});

test('property: failed writes leave state unchanged and do not poison the queue', async t => {
 const dir=await mkdtemp(path.join(tmpdir(),'cc-settings-'));
 t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}));
 const store=new ConfigStore({userDataPath:dir}); await store.load();
 for(const port of [1024,3065,65535]) {
  await store.update({port,logLevel:'info'});
  const committed=store.raw();
  const tmp=store.filePath+'.tmp';
  await mkdir(tmp);
  try {
   const writes=[{port:3070},{logLevel:'error'}].map(patch=>store.update(patch));
   assert.deepEqual((await Promise.allSettled(writes)).map(result=>result.status),['rejected','rejected']);
   assert.deepEqual(store.raw(),committed);
   assert.deepEqual(JSON.parse(await readFile(store.filePath,'utf8')),committed);
  } finally { await rmdir(tmp); }
  const recovered=[{logLevel:'debug'},{logLevel:'warn'}].map(patch=>store.update(patch));
  assert.deepEqual((await Promise.all(recovered)).map(config=>config.logLevel),['debug','warn']);
  assert.deepEqual(JSON.parse(await readFile(store.filePath,'utf8')),{...committed,logLevel:'warn'});
 }
});
