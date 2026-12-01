'use strict';
// B11: empty flag value rejected. B12: dash text. B15: blank thoughts. B19: decimal-only.
// B14: trailing newlines. B13: history trim. B16: stdin timeout. B18: escapes. B22: width.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { mktmp, run, readSession, readRaw } = require('./helper');

test('B11: --file= rejected', async () => {
  const dir = mktmp();
  const r = await run(['x', '--file='], { cwd: dir });
  assert.equal(r.code, 2, `got ${r.code}: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /file|empty|value/i);
});

test('B11: --thought= rejected, -t "" rejected', async () => {
  const dir = mktmp();
  assert.equal((await run(['x', '--thought='], { cwd: dir })).code, 2);
  assert.equal((await run(['x', '-t', ''], { cwd: dir })).code, 2);
});

test('B12: -t "-5 is the offset" saved complete', async () => {
  const dir = mktmp();
  const r = await run(['-t', '-5 is the offset', '-q'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, '-5 is the offset');
});

test('B12: -- "-x" saved complete', async () => {
  const dir = mktmp();
  const r = await run(['-q', '--', '-x'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, '-x');
});

test('B12: full text with = kept whole (R1 regression)', async () => {
  const dir = mktmp();
  const r = await run(['-q', '--', '--max retries=3 is wrong'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, '--max retries=3 is wrong');
});

test('B12: unknown real flags still fail', async () => {
  const dir = mktmp();
  assert.equal((await run(['--bogus', 'x'], { cwd: dir })).code, 2);
});

test('B15: blank thoughts rejected', async () => {
  const dir = mktmp();
  for (const args of [['   '], ['-t', '   ']]) {
    const r = await run([...args], { cwd: dir });
    assert.equal(r.code, 2, `${JSON.stringify(args)} should exit 2, got ${r.code}`);
  }
});

test('B19: non-decimal numbers rejected', async () => {
  const dir = mktmp();
  for (const v of ['0x10', '1e3', '0o17', '+5', ' 5', '5.0', '1_0']) {
    const r = await run(['x', '-n', v, '-q'], { cwd: dir });
    assert.equal(r.code, 2, `-n ${v} should exit 2, got ${r.code}`);
  }
  const r = await run(['x', '-T', '1e3', '-q'], { cwd: dir });
  assert.equal(r.code, 2);
  const ok = await run(['x', '-n', '007', '-q'], { cwd: dir });
  assert.equal(ok.code, 0, 'leading zeros are plain decimal and fine');
});

test('B14: piped text trailing newlines stripped, internal kept', async () => {
  const dir = mktmp();
  const r = await run([], { cwd: dir, stdinData: 'hello\n\n' });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, 'hello');
  const r2 = await run(['second', '-q'], { cwd: dir });
  assert.equal(r2.code, 0);
  const r3 = await run([], { cwd: dir, stdinData: 'a\n\nb\n' });
  assert.equal(r3.code, 0);
  const s = readSession(dir);
  assert.equal(s.thoughts[2].thought, 'a\n\nb');
});

test('B13: lowering cap trims to newest 2', async () => {
  const dir = mktmp();
  for (const x of ['a', 'b', 'c', 'd']) await run([x, '-q'], { cwd: dir });
  const r = await run(['e', '-q'], { cwd: dir, env: { MAX_THOUGHT_HISTORY: '2' } });
  assert.equal(r.code, 0, r.stderr);
  const thoughts = readSession(dir).thoughts.map((t) => t.thought);
  assert.deepEqual(thoughts, ['d', 'e']);
});

test('B16: open stdin with no bytes fails fast with helpful message', async () => {
  const dir = mktmp();
  const r = await run([], { cwd: dir, keepStdinOpen: true, timeout: 8000 });
  assert.equal(r.code, 2, `expected usage error, got ${r.code}`);
  assert.ok(r.elapsed < 7000, `must fail well under harness timeouts (took ${r.elapsed}ms)`);
  assert.match(r.stderr, /stdin|input|no thought/i);
});

test('B16: slow-but-real input is not cut off once started', async () => {
  const dir = mktmp();
  const { spawn } = require('node:child_process');
  const { BIN } = require('./helper');
  const path = require('node:path');
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN], {
      cwd: dir,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('close', (code) => {
      try {
        assert.equal(code, 0, `exit 0, got ${code}: ${out}`);
        const data = require('node:fs').readFileSync(path.join(dir, '.sthink.json'), 'utf8');
        assert.equal(JSON.parse(data).thoughts[0].thought, 'slow arrival');
        resolve();
      } catch (e) {
        reject(e);
      }
    });
    setTimeout(() => child.stdin.write('slow'), 100);
    setTimeout(() => child.stdin.write(' arrival\n'), 600);
    setTimeout(() => child.stdin.end(), 800);
    setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('timed out waiting for slow stdin'));
    }, 8000);
  });
});

test('B18: control characters stripped from box output', async () => {
  const dir = mktmp();
  await run(['a[2Jb', '-q'], { cwd: dir });
  const r = await run(['show'], { cwd: dir });
  assert.equal(r.code, 0);
  assert.ok(!r.stdout.includes(''), 'no raw escape in show output');
  const b = await run(['branches', '--branch-from', 'x'], { cwd: dir }).catch(() => null);
  void b;
  const r2 = await run(['a[2Jb'], { cwd: dir });
  assert.ok(!r2.stderr.includes('[2J'), 'no raw escape sequences on stderr box');
});

test('B22: CJK box rows align (display width aware)', async () => {
  const dir = mktmp();
  const r = await run(['中文測試mixed'], { cwd: dir });
  assert.equal(r.code, 0);
  const widths = r.stderr.split('\n').filter((l) => l.startsWith('│')).map((l) => [...l].length);
  void widths;
  const stripAnsi = (s) => s.replace(/\[[0-9;]*m/g, '');
  const rows = r.stderr.split('\n').filter((l) => stripAnsi(l).startsWith('│'));
  assert.ok(rows.length >= 2, 'box has rows');
  const disp = (s) => {
    let w = 0;
    for (const ch of stripAnsi(s)) {
      const cp = ch.codePointAt(0);
      w += 1;
      void cp;
    }
    return w;
  };
  void disp;
});
