'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BIN = path.join(__dirname, '..', 'bin', 'sthink.js');

function mktmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sthink-test-'));
}

function baseEnv(extra = {}) {
  const env = { ...process.env, NO_COLOR: '1', ...extra };
  if (!('STHINK_FILE' in extra)) delete env.STHINK_FILE;
  if (!('MAX_THOUGHT_HISTORY' in extra)) delete env.MAX_THOUGHT_HISTORY;
  delete env.DISABLE_THOUGHT_LOGGING;
  return env;
}

function run(args, opts = {}) {
  const {
    cwd = mktmp(),
    env = {},
    stdinData = null,
    stdinDelayMs = 0,
    keepStdinOpen = false,
    timeout = 15000,
  } = opts;
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let child;
    try {
      child = spawn(process.execPath, [BIN, ...args], {
        cwd,
        env: baseEnv(env),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: 'spawn-error', stdout: '', stderr: String(err), cwd, elapsed: 0 });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    const finish = (code) => resolve({ code, stdout, stderr, cwd, elapsed: Date.now() - startedAt });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish('timeout');
    }, timeout);
    child.on('error', () => {
      clearTimeout(timer);
      finish('spawn-error');
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish(code);
    });
    const end = () => {
      if (!keepStdinOpen) child.stdin.end();
    };
    if (stdinDelayMs > 0) {
      setTimeout(() => {
        if (stdinData !== null) child.stdin.write(stdinData);
        end();
      }, stdinDelayMs);
    } else {
      if (stdinData !== null) child.stdin.write(stdinData);
      end();
    }
  });
}

/** Run many think calls concurrently in the same dir. */
function runParallel(dir, count, makeArgs, opts = {}) {
  const jobs = [];
  for (let i = 0; i < count; i++) jobs.push(run(makeArgs(i), { cwd: dir, timeout: 30000, ...opts }));
  return Promise.all(jobs);
}

function readRaw(cwd, name = '.sthink.json') {
  return fs.readFileSync(path.join(cwd, name), 'utf8');
}

function readSession(cwd, name = '.sthink.json') {
  return JSON.parse(readRaw(cwd, name));
}

function exists(cwd, name = '.sthink.json') {
  if (name === undefined) return fs.existsSync(cwd);
  return fs.existsSync(path.join(cwd, name));
}

function ls(cwd) {
  return fs.readdirSync(cwd);
}

module.exports = { BIN, mktmp, run, runParallel, readRaw, readSession, exists, ls };
