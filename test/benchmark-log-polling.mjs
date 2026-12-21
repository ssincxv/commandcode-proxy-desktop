import assert from 'node:assert/strict';
import { Service } from '../desktop/main/service.mjs';
import { LogView } from '../desktop/renderer/log-view.mjs';

const baseline=process.argv[2]==='baseline';
const service=new Service({});
for(let index=0;index<300;index++)service.log({level:'info',message:`${index} ${'x'.repeat(3995)}`});
const view=Object.assign(Object.create(LogView.prototype),{node:{textContent:'',scrollTop:0},hasSelection:()=>false});
const expected=service.logs.map(entry=>`${entry.time}  ${entry.message}`).join('\n');
let previous;
function poll(){
 const wire=structuredClone(service.snapshot(baseline?undefined:previous?.logRevision));
 previous={...wire,logs:wire.logs??previous.logs};
 view.render(previous.logs,'all');
 return wire;
}
function size(payload){return Buffer.byteLength(JSON.stringify(payload));}
const firstBytes=size(poll());
const steadyBytes=size(poll());
const samples=[];
for(let sample=0;sample<7;sample++){
 global.gc();
 const start=performance.now();
 for(let index=0;index<500;index++)poll();
 if(sample>=2)samples.push(performance.now()-start);
 assert.equal(view.node.textContent,expected);
}
samples.sort((left,right)=>left-right);
console.log({mode:baseline?'baseline':'optimized',pollsPerSample:500,medianMs:samples[2],firstBytes,steadyBytes,peakRssKiB:process.resourceUsage().maxRSS});
