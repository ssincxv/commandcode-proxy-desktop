import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { ModelLibrary } from '../desktop/renderer/model-library.mjs';
import { loadErrorSummary, referenceErrorSummary } from './error-summary-support.mjs';

const target = process.argv[2];
const baseline = process.argv[3] === 'baseline';
let exercise;
if (target === 'summary') {
  const input = ' x'.repeat(4_000_000);
  const summarize = baseline ? referenceErrorSummary : loadErrorSummary();
  const expected = 'x '.repeat(250) + '…(7999499 more)';
  exercise = () => {
    if (summarize(input) !== expected) throw new Error('Changed log summary');
  };
} else if (target === 'models') {
  const size = Number(process.argv[4] ?? 16000);
  const names = Array.from({ length:size }, (_, index) => `model-${index}`);
  let run = ModelLibrary.prototype.run;
  if (baseline) {
    const source = readFileSync(0, 'utf8');
    const method = /^ async run\(\)\{[\s\S]*?^ }/m.exec(source);
    if (!method) throw new Error('Pass the baseline model-library.mjs on stdin');
    run = new Function(`return ({${method[0]}}).run`)();
  }
  globalThis.document = { querySelector:() => ({ disabled:false }) };
  const cards = names.map(model => {
    const result = {};
    return { dataset:{ model }, querySelector:() => result };
  });
  const state = { list:{ children:cards }, selected:new Set([...names].reverse()), button:{}, notice:() => {} };
  state.api = { async 'speed-test'(name) {
    if (name !== names.at(-1)) throw new Error('Changed selection order');
    state.cancelled = true;
    return { tokensPerSecond:null, firstTextMs:0, totalMs:0 };
  } };
  exercise = () => run.call(state);
} else {
  throw new Error('Expected target summary or models');
}

const samples = [];
for (let index=0; index<7; index++) {
  global.gc?.();
  const start = performance.now();
  await exercise();
  if (index >= 2) samples.push(performance.now() - start);
  if (index >= 2) console.log(`${target} sample ${index-1}/5`);
}
samples.sort((left,right) => left-right);
console.log(JSON.stringify({ target, baseline, medianMs:samples[2], maxRssKiB:process.resourceUsage().maxRSS,
  node:process.version, samples }));
