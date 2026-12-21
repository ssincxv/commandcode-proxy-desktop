import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

export const sourceProxy = new URL('../proxy.mjs', import.meta.url);

export function loadIdleWatchdog(entry, globals = {}) {
  const source = readFileSync(entry === '-' ? 0 : entry, 'utf8');
  const declaration = /^function createIdleWatchdog\(timeoutMs\) \{[\s\S]*?^\}/m.exec(source);
  if (!declaration) throw new Error('Missing createIdleWatchdog declaration');
  return runInNewContext(`${declaration[0]}\ncreateIdleWatchdog`, { Promise, setTimeout, clearTimeout, ...globals });
}
