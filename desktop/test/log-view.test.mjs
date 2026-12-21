import assert from 'node:assert/strict';
import test from 'node:test';
import { LogView } from '../renderer/log-view.mjs';

test('property: repeated polls do not reformat logs and filtering preserves selection behavior',()=>{
 for(const dragging of [false,true])for(const selected of [false,true]){
  let reads=0;
  const history=[{time:'12:00',level:'info',get message(){reads++;return 'first';}}];
  const next=[...history,{time:'12:01',level:'warn',message:'second'}];
  let text='initial', nodeReads=0;
  const node={get textContent(){nodeReads++;return text;},set textContent(value){text=value;},scrollTop:42};
  const view=Object.assign(Object.create(LogView.prototype),{node,dragging,hasSelection:()=>selected});
  view.render(history,'all');
  for(let poll=0;poll<10;poll++)view.render(history,'all');
  assert.equal(reads,1);
  assert.equal(nodeReads,dragging||selected?0:1);
  assert.equal(text,dragging||selected?'initial':'12:00  first');
  view.render(next,'all');
  assert.equal(view.pending,'12:00  first\n12:01  second');
  assert.equal(reads,2);
  view.render(next,'warn',true);
  assert.equal(node.textContent,'12:01  second');
  assert.equal(node.scrollTop,42);
  view.render(next,'error',true);
  assert.equal(node.textContent,'暂无日志');
 }
});
