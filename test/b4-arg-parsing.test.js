'use strict';
// B4: command after flags. B5: typo detection. B6: extra text. B20: --done --next.
// B21: commands reject think-only flags. B10: boolean flags reject values.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mktmp, run, readSession, exists } = require('./helper');

test('B4: command recognized after flags', async () => {
  const dir = mktmp();
  await run(['first', '-q'], { cwd: dir });
  const r = await run(['-f', '.sthink.json', 'show'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /#1\/1/);
});

test('B4: -q status runs status, not a thought', async () => {
  const dir = mktmp();
  const r = await run(['-q', 'status'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  const status = JSON.parse(r.stdout);
  assert.equal(status.thoughtHistoryLength, 0);
});

test('B4: flag values are not mistaken for commands', async () => {
  const dir = mktmp();
  const r = await run(['-t', 'show', '-q'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, 'show');
});

test('B5: mistyped command errors with suggestion', async () => {
  const dir = mktmp();
  const r = await run(['shwo'], { cwd: dir });
  assert.equal(r.code, 2, `expected usage error, got ${r.code}: ${r.stdout}`);
  assert.match(r.stderr, /show/i, 'suggests show');
  assert.ok(!exists(dir, '.sthink.json'), 'nothing recorded');
});

test('B5: real one-word thought logs still recorded', async () => {
  const dir = mktmp();
  const r = await run(['think', 'logs', '-q'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, 'logs');
  const r2 = await run(['logs'], { cwd: dir });
  assert.equal(r2.code, 0, r2.stderr);
});

test('B5: shwo after think records it', async () => {
  const dir = mktmp();
  const r = await run(['think', 'shwo', '-q'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, 'shwo');
});

test('B6: extra text after status is a usage error', async () => {
  const dir = mktmp();
  const r = await run(['status', 'of', 'the', 'server', 'is', 'bad'], { cwd: dir });
  assert.equal(r.code, 2, `expected 2, got ${r.code}`);
  assert.match(r.stderr, /unexpected|extra|usage/i);
});

test('B10: --done=false is a usage error', async () => {
  const dir = mktmp();
  const r = await run(['x', '--done=false'], { cwd: dir });
  assert.equal(r.code, 2);
  assert.ok(!exists(dir, '.sthink.json'), 'rejected call writes nothing');
});

test('B20: --done --next rejected as contradictory', async () => {
  const dir = mktmp();
  const r = await run(['x', '--done', '--next'], { cwd: dir });
  assert.equal(r.code, 2, `expected 2, got ${r.code}`);
  assert.ok(!exists(dir, '.sthink.json'));
});

test('B21: status rejects think-only flags', async () => {
  const dir = mktmp();
  for (const args of [['status', '-n', '5'], ['status', '-t', 'zzz'], ['show', '-n', '5'], ['branches', '--done']]) {
    const r = await run(args, { cwd: dir });
    assert.equal(r.code, 2, `${args.join(' ')} should exit 2, got ${r.code}`);
  }
});

test('B6: explicit think keeps its words together', async () => {
  const dir = mktmp();
  const r = await run(['think', 'status', 'report', '-q'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, 'status report');
});
