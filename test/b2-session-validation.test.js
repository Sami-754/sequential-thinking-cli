'use strict';
// B2: corrupt session file -> exit 1, file untouched. B3: non-session JSON refused.
// B17: malformed records rejected with clear message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { mktmp, run, readRaw } = require('./helper');

test('B2: corrupt session file exits 1 and leaves file byte-for-byte unchanged', async () => {
  const dir = mktmp();
  fs.writeFileSync(path.join(dir, '.sthink.json'), '{bad');
  const r = await run(['x'], { cwd: dir });
  assert.equal(r.code, 1, `expected exit 1, got ${r.code}: ${r.stdout}${r.stderr}`);
  assert.equal(readRaw(dir), '{bad');
  assert.match(r.stderr, /corrupt|invalid|parse|JSON/i, 'clear message on stderr');
  assert.ok(!r.stdout.includes('{bad'), 'no JSON error blob confused for JSON on stdout');
});

test('B3: clear refuses a file that is not a session', async () => {
  const dir = mktmp();
  fs.writeFileSync(path.join(dir, 'p.json'), '{"name":"app"}');
  const r = await run(['clear', '-f', 'p.json'], { cwd: dir });
  assert.equal(r.code, 1, `expected exit 1, got ${r.code}: ${r.stderr}`);
  assert.equal(readRaw(dir, 'p.json'), '{"name":"app"}');
});

test('B3: think refuses a file that is valid JSON but not a session', async () => {
  const dir = mktmp();
  fs.writeFileSync(path.join(dir, 'p.json'), '{"name":"app"}');
  const r = await run(['hello', '-f', 'p.json'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.equal(readRaw(dir, 'p.json'), '{"name":"app"}');
});

test('B17: null record rejected cleanly', async () => {
  const dir = mktmp();
  fs.writeFileSync(path.join(dir, '.sthink.json'), '{"thoughts":[null]}');
  const r = await run(['show'], { cwd: dir });
  assert.equal(r.code, 1, `expected 1, got ${r.code}`);
  assert.match(r.stderr, /invalid|corrupt|thought/i);
});

test('B17: missing totalThoughts does not produce record missing totalThoughts', async () => {
  const dir = mktmp();
  await run(['first', '-q'], { cwd: dir });
  const data = JSON.parse(readRaw(dir));
  delete data.thoughts[0].totalThoughts;
  fs.writeFileSync(path.join(dir, '.sthink.json'), JSON.stringify(data));
  const r = await run(['show'], { cwd: dir });
  assert.equal(r.code, 1, 'record without totalThoughts is rejected');
});

test('B17: wrong field types rejected', async () => {
  const dir = mktmp();
  const bad = { thoughts: [{ thought: 42, thoughtNumber: 'x', totalThoughts: 1, nextThoughtNeeded: true }] };
  fs.writeFileSync(path.join(dir, '.sthink.json'), JSON.stringify(bad));
  const r = await run(['show'], { cwd: dir });
  assert.equal(r.code, 1);
});
