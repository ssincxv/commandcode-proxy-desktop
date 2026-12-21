import { loadIdleWatchdog, sourceProxy } from './idle-watchdog-support.mjs';

if (typeof globalThis.gc !== 'function') throw new Error('Run node with --expose-gc');
const createWatchdog = loadIdleWatchdog(process.argv[2] ?? sourceProxy);
const timer = setInterval(() => console.log(`Watchdog benchmark: ${Math.round(process.uptime())}s`), 5000);
const reader = { read: () => Promise.resolve({ done: false }) };
const snapshot = () => {
  globalThis.gc();
  globalThis.gc();
  return process.memoryUsage();
};

try {
  for (const reads of [10000, 250000]) {
    const samples = [];
    for (let sample = 0; sample < 5; sample++) {
      const watchdog = createWatchdog(120000);
      const read = watchdog.read
        ? () => watchdog.read(reader)
        : () => Promise.race([reader.read(), watchdog.arm()]);
      try {
        for (let index = 0; index < 1000; index++) await read();
        const initial = snapshot();
        for (let index = 0; index < reads; index++) await read();
        const live = snapshot();
        await read();
        samples.push({ heapDeltaBytes: live.heapUsed - initial.heapUsed, rssBytes: live.rss });
      } finally {
        watchdog.dispose();
      }
    }
    console.log(JSON.stringify({ node: process.version, reads, samples }));
  }
} finally {
  clearInterval(timer);
}
