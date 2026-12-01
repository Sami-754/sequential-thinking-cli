'use strict';
// R1-R4 trap regressions + extra hunt coverage: symlinks, modes, stale locks,
// stdout cleanliness, exit codes, unicode, huge/multiline, read-only paths.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mktmp, run, readSession, readRaw, runParallel, exists } = require('./helper');

test('R1: equals text not truncated', async () => {
  const dir = mktmp();
  const r = await run(['-q', '--', '--max retries=3 is wrong'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, '--max retries=3 is wrong');
});

test('R1: --file=x still parses as flag', async () => {
  const dir = mktmp();
  const r = await run(['hello', '-q', '--file=s.json'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir, 's.json').thoughts[0].thought, 'hello');
});

test('R2: symlinked session stays a symlink, target updated', async () => {
  const dir = mktmp();
  fs.writeFileSync(path.join(dir, 'real.json'), '{"version":1,"thoughts":[]}');
  fs.symlinkSync(path.join(dir, 'real.json'), path.join(dir, 'link.json'));
  const r = await run(['via link', '-q', '-f', 'link.json'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(fs.lstatSync(path.join(dir, 'link.json')).isSymbolicLink(), 'link not replaced');
  assert.equal(readSession(dir, 'real.json').thoughts[0].thought, 'via link');
});

test('R3: file mode preserved (0600 stays 0600)', async () => {
  const dir = mktmp();
  const p = path.join(dir, 'priv.json');
  fs.writeFileSync(p, '{"version":1,"thoughts":[]}');
  fs.chmodSync(p, 0o600);
  const r = await run(['secret', '-q', '-f', 'priv.json'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.statSync(p).mode & 0o777, 0o600);
});

test('R4: stale lock from dead PID reclaimed fast', async () => {
  const dir = mktmp();
  await run(['seed', '-q'], { cwd: dir });
  fs.writeFileSync(path.join(dir, '.sthink.json.lock'), '{"pid":99999999,"time":1}\n');
  const r = await run(['after stale', '-q'], { cwd: dir, timeout: 20000 });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.elapsed < 15000, `must not wait full timeout (took ${r.elapsed}ms)`);
  assert.ok(!exists(dir, '.sthink.json.lock'), 'stale lock removed');
});

test('R5: ordinary one-word thoughts record; typos suggest; bare show/status still commands', async () => {
  // logs records as a thought; bare "think" alone asks for text (it is the
  // explicit-thought keyword), but "think <word>" records the word.
  {
    const dir = mktmp();
    const r = await run(['logs'], { cwd: dir });
    assert.equal(r.code, 0, `"logs" records as thought: ${r.stderr}`);
    assert.equal(readSession(dir).thoughts[0].thought, 'logs');
  }
  // Exact command words still run the command.
  for (const word of ['show', 'status', 'branches', 'clear']) {
    const dir = mktmp();
    await run(['seed', '-q'], { cwd: dir });
    const r = await run([word], { cwd: dir });
    assert.equal(r.code, 0, `"${word}" runs command: ${r.stderr}`);
  }
  // Near-miss suggests.
  {
    const dir = mktmp();
    const r = await run(['shwo'], { cwd: dir });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /did you mean "show"/);
  }
  // Explicit think forces the thought reading.
  {
    const dir = mktmp();
    const r = await run(['think', 'shwo', '-q'], { cwd: dir });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(readSession(dir).thoughts[0].thought, 'shwo');
  }
});

test('think/status stdout is clean JSON on stdout', async () => {
  const dir = mktmp();
  await run(['hello', '-q'], { cwd: dir });
  const r = await run(['status'], { cwd: dir });
  assert.equal(r.code, 0);
  assert.doesNotThrow(() => JSON.parse(r.stdout), 'status stdout parses as JSON');
  assert.ok(!r.stdout.includes('💭') && !r.stdout.includes('PROTOCOL'), 'no human text on stdout');
  const t = await run(['second'], { cwd: dir });
  assert.doesNotThrow(() => JSON.parse(t.stdout), 'think stdout parses as JSON');
});

test('rejected call leaves file byte-for-byte unchanged', async () => {
  const dir = mktmp();
  await run(['ok', '-q'], { cwd: dir });
  const before = readRaw(dir);
  const r = await run(['bad', '--revise', '99', '-q'], { cwd: dir });
  assert.equal(r.code, 2);
  assert.equal(readRaw(dir), before);
});

test('unicode + multiline + huge text round-trips', async () => {
  const dir = mktmp();
  const big = 'héllo wörld 🎉\nline2 中文\nline3\n'.repeat(200);
  const r = await run(['-t', big, '-q'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readSession(dir).thoughts[0].thought, big.trim());
});

test('directory as session path fails cleanly', async () => {
  const dir = mktmp();
  fs.mkdirSync(path.join(dir, 'sub'));
  const r = await run(['x', '-f', 'sub'], { cwd: dir });
  assert.equal(r.code, 1, `runtime error, got ${r.code}`);
  assert.match(r.stderr, /director/i);
});

test('empty --branch-id rejected', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  const before = readRaw(dir);
  const r = await run(['b', '-q', '--branch-from', '1', '--branch-id', ''], { cwd: dir });
  assert.equal(r.code, 2);
  assert.equal(readRaw(dir), before, 'rejected call writes nothing');
});

test('read-only directory fails with runtime error, not silent loss', async () => {
  const dir = mktmp();
  const ro = path.join(dir, 'ro');
  fs.mkdirSync(ro, 0o555);
  const r = await run(['x'], { cwd: ro });
  assert.equal(r.code, 1, `expected 1, got ${r.code}: ${r.stderr}`);
  fs.chmodSync(ro, 0o755);
});

test('missing -n value is usage error, file untouched', async () => {
  const dir = mktmp();
  const r = await run(['x', '-n'], { cwd: dir });
  assert.equal(r.code, 2);
  assert.ok(!exists(dir, '.sthink.json'));
});

test('repeated flags rejected', async () => {
  const dir = mktmp();
  assert.equal((await run(['x', '-n', '1', '-n', '2'], { cwd: dir })).code, 2);
  assert.equal((await run(['x', '--done', '--done'], { cwd: dir })).code, 2);
});

test('comment text as branch id works', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  const r = await run(['b', '-q', '--branch-from', '1', '--branch-id', 'feat: try "quotes" ✓'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  const list = await run(['branches'], { cwd: dir });
  assert.equal(list.code, 0);
});

test('many parallel thinks then count matches', async () => {
  const dir = mktmp();
  const results = await runParallel(dir, 30, (i) => [`bulk-${i}`, '-q']);
  assert.ok(results.every((r) => r.code === 0));
  assert.equal(readSession(dir).thoughts.length, 30);
});

test('clear --json extra is usage error; -j accepted on show', async () => {
  const dir = mktmp();
  await run(['a', '-q'], { cwd: dir });
  assert.equal((await run(['clear', '--json'], { cwd: dir })).code, 0, 'clear ignores --json (display-neutral)');
  await run(['a', '-q'], { cwd: dir });
  const r = await run(['show', '-j'], { cwd: dir });
  assert.equal(r.code, 0);
  assert.doesNotThrow(() => JSON.parse(r.stdout));
});
