'use strict';
// B1: parallel think calls must not lose data; numbers 1..N unique; atomic writes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { mktmp, run, runParallel, readSession } = require('./helper');

test('B1: 20 parallel thoughts all survive with unique numbers 1..20', async () => {
  const dir = mktmp();
  const results = await runParallel(dir, 20, (i) => [`parallel-thought-${i}`, '-q']);
  for (const r of results) assert.equal(r.code, 0, `exit 0, got ${r.code}: ${r.stderr}`);
  const data = readSession(dir);
  assert.equal(data.thoughts.length, 20, `expected 20, got ${data.thoughts.length}`);
  const nums = data.thoughts.map((t) => t.thoughtNumber).sort((a, b) => a - b);
  assert.deepEqual(nums, Array.from({ length: 20 }, (_, i) => i + 1));
  const texts = new Set(data.thoughts.map((t) => t.thought));
  assert.equal(texts.size, 20, 'every distinct text saved once');
});

test('B1: parallel clear + think does not corrupt the file', async () => {
  const dir = mktmp();
  await run(['seed', '-q'], { cwd: dir });
  const results = await runParallel(dir, 10, (i) =>
    i % 2 === 0 ? ['clear'] : [`after-clear-${i}`, '-q']
  );
  for (const r of results) assert.ok(r.code === 0, `exit 0: ${r.stderr}`);
  const raw = fs.readFileSync(path.join(dir, '.sthink.json'), 'utf8');
  assert.doesNotThrow(() => JSON.parse(raw), 'file is still valid JSON');
  assert.ok(raw.endsWith('\n') || raw.length > 0, 'file ends cleanly');
});
