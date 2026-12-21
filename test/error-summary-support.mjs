import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { installedProxy } from './tool-image-budget-support.mjs';

export function loadErrorSummary() {
  const declaration = /^function summarizeUpstreamError\([^\n]*\) \{[\s\S]*?^\}/m.exec(readFileSync(installedProxy, 'utf8'));
  if (!declaration) throw new Error('Missing summarizeUpstreamError declaration');
  return runInNewContext(`${declaration[0]}\nsummarizeUpstreamError`);
}

export function referenceErrorSummary(text, limit = 500) {
  if (!text) return '';
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > limit ? flat.slice(0, limit) + '…(' + (flat.length - limit) + ' more)' : flat;
}
