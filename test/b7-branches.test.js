'use strict';
// B7: branches derived from saved thoughts. B8: hostile ids. B9: unknown refs rejected.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mktmp, run, readSession } = require('./helper');

test('B7: branches survive a reload and show in think output', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  await run(['b', '-q', '--branch-from', '1', '--branch-id', 'x'], { cwd: dir });
  const r = await run(['c', '-q'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.branches, ['x'], 'third result still lists branch x');
  const b = await run(['branches'], { cwd: dir });
  assert.match(b.stdout, /x \(1 thought\)/);
  const data = readSession(dir);
  assert.equal(data.thoughts.filter((t) => t.branchId === 'x').length, 1);
});

test('B8: hostile branch ids do not crash', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'x']) {
    const r = await run(['b', '-q', '--branch-from', '1', '--branch-id', id, '-n', '2'], { cwd: dir });
    void r;
    await run(['clear'], { cwd: dir });
    await run(['a', '-q'], { cwd: dir });
  }
  const r = await run(['b', '-q', '--branch-from', '1', '--branch-id', 'constructor'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  const list = await run(['branches'], { cwd: dir });
  assert.equal(list.code, 0, list.stderr);
  assert.match(list.stdout, /constructor/);
  const st = await run(['status'], { cwd: dir });
  assert.equal(st.code, 0, st.stderr);
  assert.ok(JSON.parse(st.stdout).branches.includes('constructor'));
});

test('B9: --revise unknown number rejected', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  const before = (await run(['status'], { cwd: dir })).stdout;
  const r = await run(['b', '--revise', '99', '-q'], { cwd: dir });
  assert.equal(r.code, 2, `expected 2, got ${r.code}: ${r.stdout}`);
  assert.match(r.stderr, /99|unknown|no such|revision/i);
  assert.equal((await run(['status'], { cwd: dir })).stdout, before, 'file unchanged');
});

test('B9: --branch-from unknown number rejected', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  const r = await run(['c', '--branch-from', '50', '--branch-id', 'y', '-q'], { cwd: dir });
  assert.equal(r.code, 2);
});

test('B9: new --branch-id without --branch-from rejected', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  const r = await run(['d', '--branch-id', 'lonely', '-q'], { cwd: dir });
  assert.equal(r.code, 2, `expected 2, got ${r.code}`);
  assert.match(r.stderr, /branch-from/i);
});

test('B9: --branch-id alone continues an existing branch', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  await run(['b', '-q', '--branch-from', '1', '--branch-id', 'feat'], { cwd: dir });
  const r = await run(['c', '-q', '--branch-id', 'feat'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  const j = await run(['branches', '--json'], { cwd: dir });
  assert.equal(JSON.parse(j.stdout).feat, 2);
});

test('B9: status and branches agree', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  await run(['b', '-q', '--branch-from', '1', '--branch-id', 'x'], { cwd: dir });
  const st = JSON.parse((await run(['status'], { cwd: dir })).stdout);
  const bj = JSON.parse((await run(['branches', '--json'], { cwd: dir })).stdout);
  assert.deepEqual(new Set(st.branches), new Set(Object.keys(bj)));
});
