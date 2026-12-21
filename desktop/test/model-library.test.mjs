import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelLibrary, modelGapTarget } from '../renderer/model-library.mjs';

test('property: gap halves resolve to their adjacent cards with stable midpoint ties',()=>{
  for(const columnGap of [4,10,25.5])for(const rowGap of [6,10,17.5]){
    const width=180,height=48,left=35.25,top=-24.5;
    const cards=Array.from({length:5},(_,index)=>{
      const x=left+(index%2)*(width+columnGap),y=top+Math.floor(index/2)*(height+rowGap);
      return { getBoundingClientRect:()=>({left:x,right:x+width,top:y,bottom:y+height}) };
    });
    for(const horizontal of [0,.25,.5,.75,1])for(const vertical of [0,.25,.5,.75,1]){
      const x=left+width+columnGap*horizontal,y=top+height+rowGap*vertical;
      assert.equal(modelGapTarget(cards,x,y,columnGap,rowGap),cards[Number(horizontal>.5)+2*Number(vertical>.5)]);
    }
    assert.equal(modelGapTarget(cards,left+width+columnGap+width/2,top+2*(height+rowGap)+height/2,columnGap,rowGap),null);
    const singleColumn=cards.filter((_,index)=>index%2===0);
    for(const fraction of [0,.25,.5,.75,1])
      assert.equal(modelGapTarget(singleColumn,left+width/2,top+height+rowGap*fraction,0,rowGap),singleColumn[Number(fraction>.5)]);
  }
});

test('property: speed test visits each card once and uses the first matching card', async () => {
  const oldDocument = globalThis.document;
  const refresh = { disabled:false };
  globalThis.document = { querySelector:() => refresh };
  try {
    for (const size of [1, 2, 5, 11, 257]) {
      const names = Array.from({ length:size }, (_, index) => `model-${index}`);
      for (const models of [names, [...names].reverse(), names.filter((_, index) => index % 2 === 0)]) {
        let visits = 0, active = 0, peak = 0;
        const calls = [];
        const cards = [...names, names[0]].map(model => {
          const result = { textContent:'' };
          return { dataset:{ get model() { visits++; return model; } }, result, querySelector:() => result };
        });
        const button = {};
        const state = {
          list:{ children:cards }, selected:new Set(models), button, notice:() => {},
          api:{ async 'speed-test'(model) {
            calls.push(model);
            peak = Math.max(peak, ++active);
            await Promise.resolve();
            active--;
            return { tokensPerSecond:null, firstTextMs:250, totalMs:500 };
          } },
        };
        await ModelLibrary.prototype.run.call(state);
        assert.deepEqual(calls, models);
        for (const [index, name] of names.entries()) {
          assert.equal(cards[index].result.textContent, models.includes(name) ? '未返回 token 用量 · 首字 0.25 秒 · 总耗时 0.50 秒' : '');
        }
        assert.equal(cards.at(-1).result.textContent, '');
        assert.equal(peak, Math.min(models.length, 3));
        assert.equal(state.running, false);
        assert.equal(refresh.disabled, false);
        assert.ok(visits <= cards.length, `${visits} lookups for ${cards.length} cards`);
      }
    }
  } finally {
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  }
});
