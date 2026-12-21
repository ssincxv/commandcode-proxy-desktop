import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { ProxyManager } from '../main/proxy-manager.mjs';
test('start and stop owns exactly one child',async()=>{
 const m=new ProxyManager({entryPath:process.execPath,entryArgs:['-e','setInterval(()=>{},1000)'],healthCheck:async()=>true});
 try {await m.start(); const pid=m.status().pid; await m.start();assert.equal(m.status().pid,pid);assert.equal(m.status().state,'running');}
 finally{await m.stop();} assert.equal(m.status().state,'stopped');assert.equal(m.status().pid,null);
});
test('spawn failure rejects without falsely reporting running',async()=>{
 const m=new ProxyManager({entryPath:'Z:/nonexistent-cc-node.exe',healthCheck:async()=>true});
 await assert.rejects(()=>m.start()); await m.stop(); assert.equal(m.status().pid,null);
});
test('failed health check terminates the owned child',async()=>{
 const m=new ProxyManager({entryPath:process.execPath,entryArgs:['-e','setInterval(()=>{},1000)'],healthCheck:async()=>false,readyTimeout:100});
 await assert.rejects(()=>m.start()); assert.equal(m.status().pid,null);
});

test('property: an obsolete health probe cannot publish running', {timeout:5000}, async()=>{
 for(const healthy of [false,true]) {
  for(const intentional of [false,true]) {
   const states=[];
   const manager=new ProxyManager({entryPath:process.execPath,entryArgs:['-e','setInterval(()=>{},1000)'],healthCheck:async()=>{
    if(intentional)await manager.stop();
    else {
     const child=manager.child;
     const exited=once(child,'exit');
     child.kill();
     await exited;
    }
    return healthy;
   }});
   manager.on('status',status=>states.push(status.state));
   try {
    await assert.rejects(manager.start(),intentional?/代理启动已取消/:/代理进程已退出/);
    assert.equal(manager.status().state,intentional?'stopped':'error');
    assert.equal(manager.status().pid,null);
    assert.equal(states.includes('running'),false);
   } finally {await manager.stop();}
  }
 }
});

test('property: startup deadlines reject late and stalled probes and reap children',{timeout:4000},async()=>{
 for(const [readyTimeout,wait] of [[30,0],[200,300],[200,Infinity]]){
  const manager=new ProxyManager({entryPath:process.execPath,entryArgs:['-e','setInterval(()=>{},1000)'],readyTimeout,
   healthCheck:()=>new Promise(resolve=>{if(Number.isFinite(wait))setTimeout(()=>resolve(true),wait);})});
  const states=[];
  manager.on('status',status=>states.push(status.state));
  try{
   await assert.rejects(manager.start(),/启动超时/);
   assert.equal(manager.status().pid,null);
   assert.equal(states.includes('running'),false);
  } finally {await manager.stop();}
 }
});
