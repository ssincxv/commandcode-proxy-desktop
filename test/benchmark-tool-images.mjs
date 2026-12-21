import { performance } from 'node:perf_hooks';
import { imageTrimmer, installedProxy, toolImage } from './tool-image-budget-support.mjs';

const source = process.argv[2] ?? installedProxy;
const samples = 9;
for (const count of [128, 4096, 50000]) {
  const iterations = Math.max(1, Math.floor(1000 / count));
  const trim = imageTrimmer(source, 1);
  const url = 'data:image/png;base64,AA==';
  const input = () => [{ role: 'user', content: Array.from({ length: count }, () => toolImage(url)) }];
  for (let warmup = 0; warmup < 3; warmup++) trim(input());
  const times = [];
  for (let sample = 0; sample < samples; sample++) {
    const batches = Array.from({ length: iterations }, input);
    const start = performance.now();
    for (const messages of batches) trim(messages);
    times.push((performance.now() - start) / iterations);
    if (batches.some(([message]) => message.content[0]._toolImage || !message.content.at(-1)._toolImage)) {
      throw new Error('Benchmark did not exercise the over-budget path');
    }
  }
  times.sort((first, second) => first - second);
  console.log(JSON.stringify({ node: process.version, count, samples, iterations,
    medianMs: times[Math.floor(samples / 2)], minMs: times[0], maxMs: times.at(-1) }));
}
