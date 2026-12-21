import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadErrorSummary, referenceErrorSummary } from './error-summary-support.mjs';


test('property: bounded error summaries preserve normalization and truncation', () => {
  const summarize = loadErrorSummary();
  const samples = [null, 0, true, 'x'.repeat(17000), '\t '.repeat(9000), 'x'.repeat(16384) + '\n'];
  const separators = ['', ' ', '\t\r\n', '\u000b\u000c\u00a0\u1680', '\u2000\u200a\u2028\u2029\u202f\u205f\u3000\ufeff', '\u0085\u180e\u200b'];
  for (const separator of separators) for (const size of [1, 17, 6000]) {
    samples.push(separator + ('\ud83d\ude42' + separator + '汉a\ud800' + separator).repeat(size) + separator);
  }
  for (const text of samples) for (const limit of [undefined, 0, 1, 2, 3, 499, 500, 501, 20000, -1, NaN, 12.5, '7']) {
    assert.equal(summarize(text, limit), referenceErrorSummary(text, limit), `length ${String(text).length}, limit ${limit}`);
  }
});
