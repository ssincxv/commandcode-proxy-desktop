import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

export const targetName = process.env.CC_TEST_PROXY_ENTRY ? 'packaged' : 'source';
const sourceProxy = new URL('../proxy.mjs', import.meta.url);
export const installedProxy = process.env.CC_TEST_PROXY_ENTRY || sourceProxy;
if (process.env.CC_TEST_PROXY_ENTRY && !readFileSync(sourceProxy).equals(readFileSync(installedProxy))) {
  throw new Error('Packaged proxy differs from source');
}

export function imageTrimmer(entry, budget, log = () => {}) {
  const source = readFileSync(entry, 'utf8');
  const declaration = /^function trimToolImages\(messages\) \{[\s\S]*?^\}/m.exec(source);
  if (!declaration) throw new Error('Missing trimToolImages declaration');
  return runInNewContext(`${declaration[0]}\ntrimToolImages`, { MAX_TOOL_IMAGE_BYTES: budget, log });
}

export function toolImage(url) {
  return { type: 'image_url', image_url: { url }, _toolImage: true };
}
