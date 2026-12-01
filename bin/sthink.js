#!/usr/bin/env node
'use strict';

/*
 * sthink — Sequential Thinking CLI.
 * Standalone, zero-dependency port of the Sequential Thinking MCP server's
 * thinking logic (@modelcontextprotocol/server-sequential-thinking, MIT),
 * with file persistence so separate invocations build on each other.
 * Any agent (or human) that can run a shell command can use it.
 */

const fs = require('fs');
const path = require('path');

const MAX_BOX_TEXT_WIDTH = 100;
const MAX_BOX_ROWS = 1000;
const DEFAULT_MAX_THOUGHT_HISTORY = 1000;

function getVersion() {
  try {
    return require(path.join(__dirname, '..', 'package.json')).version;
  } catch {
    return '0.0.0';
  }
}

/* ---------- colour (minimal chalk replacement) ---------- */

let useColor = !!process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\u001b[${code}m${s}\u001b[39m` : s);
const blue = paint(34);
const yellow = paint(33);
const green = paint(32);

/* ---------- text display: sanitize + terminal column width ---------- */
// Zero-dependency approximation of terminal column width.
// Limits: exact wcwidth needs large Unicode tables we do not ship.
// Covered: ASCII, CJK wide blocks, Hangul, common emoji, combining marks
// (including Devanagari/Bengali/Tamil/Telugu/Arabic/Hebrew/Thai marks).
// Flag pairs (regional indicators), ZWJ sequences, and some Indic
// conjuncts may still be off by a column; the box stays readable.
function isWide(cp) {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x231a && cp <= 0x231b) ||
    (cp >= 0x2329 && cp <= 0x232a) ||
    (cp >= 0x23e9 && cp <= 0x23ec) ||
    cp === 0x23f0 || cp === 0x23f3 ||
    (cp >= 0x25fd && cp <= 0x25fe) ||
    (cp >= 0x2614 && cp <= 0x2615) ||
    (cp >= 0x2648 && cp <= 0x2653) ||
    cp === 0x267f || cp === 0x2693 || cp === 0x26a1 ||
    (cp >= 0x26aa && cp <= 0x26ab) ||
    (cp >= 0x26bd && cp <= 0x26be) ||
    (cp >= 0x26c4 && cp <= 0x26c5) ||
    cp === 0x26ce || cp === 0x26d4 || cp === 0x26ea ||
    (cp >= 0x26f2 && cp <= 0x26f3) || cp === 0x26f5 || cp === 0x26fa || cp === 0x26fd ||
    cp === 0x2705 || (cp >= 0x270a && cp <= 0x270b) || cp === 0x2728 || cp === 0x274c ||
    cp === 0x274e || (cp >= 0x2753 && cp <= 0x2755) || cp === 0x2757 ||
    (cp >= 0x2795 && cp <= 0x2797) || cp === 0x27b0 || cp === 0x27bf ||
    (cp >= 0x2b1b && cp <= 0x2b1c) || cp === 0x2b50 || cp === 0x2b55 ||
    (cp >= 0x2e80 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd)
  );
}

function charWidth(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (cp === 0x200d || cp === 0x2060 || cp === 0xfeff) return 0;
  if (cp >= 0xfe00 && cp <= 0xfe0f) return 0;
  if (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x0483 && cp <= 0x0489) ||
    (cp >= 0x0591 && cp <= 0x05bd) || cp === 0x05bf || (cp >= 0x05c1 && cp <= 0x05c2) ||
    (cp >= 0x05c4 && cp <= 0x05c5) || cp === 0x05c7 ||
    (cp >= 0x0610 && cp <= 0x061a) || (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 ||
    cp === 0x093c || (cp >= 0x093e && cp <= 0x094d) || (cp >= 0x0951 && cp <= 0x0957) ||
    cp === 0x09bc || (cp >= 0x09be && cp <= 0x09cc) || cp === 0x09d7 ||
    (cp >= 0x09e2 && cp <= 0x09e3) ||
    (cp >= 0x0bbe && cp <= 0x0bcd) || cp === 0x0bd7 ||
    (cp >= 0x0c3e && cp <= 0x0c4d) || (cp >= 0x0c55 && cp <= 0x0c56) ||
    cp === 0x0e31 || (cp >= 0x0e34 && cp <= 0x0e3a) || (cp >= 0x0e47 && cp <= 0x0e4e) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  ) return 0;
  return isWide(cp) ? 2 : 1;
}

function strWidth(s) {
  let w = 0;
  for (const ch of s) w += charWidth(ch.codePointAt(0));
  return w;
}

function padTo(s, target) {
  const pad = target - strWidth(s);
  return pad > 0 ? s + ' '.repeat(pad) : s;
}

function sanitizeDisplay(s) {
  return String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function damerau(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev2 = new Array(n + 1);
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      }
    }
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[n];
}

// True when arg looks like a flag (so it must never be treated as thought
// text or silently swallowed as a value). Real flags never contain
// whitespace, so dash-led text with spaces (e.g. "--max retries=3 is wrong")
// is thought text, while "--bogus" is an unknown flag. A dash followed by a
// non-letter (e.g. "-5") is thought text, not a flag.
function looksLikeFlag(arg) {
  if (arg === '--') return true;
  if (!arg.startsWith('-') || arg.length < 2) return false;
  if (/\s/.test(arg)) return false;
  const rest = arg[1] === '-' ? arg.slice(2) : arg.slice(1);
  return /^[A-Za-z]/.test(rest);
}

/* ---------- core logic (ported from upstream lib.ts) ---------- */

function readMaxThoughtHistory() {
  const raw = (process.env.MAX_THOUGHT_HISTORY ?? '').trim();
  if (raw === '') return DEFAULT_MAX_THOUGHT_HISTORY;
  const value = Number(raw);
  if (/^\d+$/.test(raw) && Number.isSafeInteger(value) && value >= 1) return value;
  console.error(
    `MAX_THOUGHT_HISTORY must be a positive integer, got "${raw}"; using ${DEFAULT_MAX_THOUGHT_HISTORY}`
  );
  return DEFAULT_MAX_THOUGHT_HISTORY;
}

function wrapByWidth(text, width) {
  const rows = [];
  let row = '';
  let rowW = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (ch === '\n') {
      rows.push(row);
      row = '';
      rowW = 0;
      continue;
    }
    const w = charWidth(cp);
    if (w === 0) {
      row += ch;
      continue;
    }
    if (rowW + w > width && row !== '') {
      rows.push(row);
      row = '';
      rowW = 0;
    }
    row += ch;
    rowW += w;
  }
  rows.push(row);
  return rows.length ? rows : [''];
}

function truncateByWidth(text, maxWidth) {
  let out = '';
  let w = 0;
  for (const ch of text) {
    const cw = charWidth(ch.codePointAt(0));
    if (w + cw > maxWidth) break;
    out += ch;
    w += cw;
  }
  return out;
}

function formatThought(t) {
  const {
    thoughtNumber,
    totalThoughts,
    thought,
    isRevision,
    revisesThought,
    branchFromThought,
    branchId,
  } = t;

  let label;
  let colour;
  let context = '';

  if (isRevision) {
    label = '🔄 Revision';
    colour = yellow;
    if (revisesThought !== undefined) context = ` (revising thought ${revisesThought})`;
  } else if (branchFromThought) {
    label = '🌿 Branch';
    colour = green;
    context =
      branchId !== undefined
        ? ` (from thought ${branchFromThought}, ID: ${branchId.replace(/[\r\n]/g, (eol) =>
            eol === '\r' ? '\\r' : '\\n'
          )})`
        : ` (from thought ${branchFromThought})`;
  } else {
    label = '💭 Thought';
    colour = blue;
  }

  const counts = ` ${thoughtNumber}/${totalThoughts}${context}`;
  const visibleHeader = sanitizeDisplay(`${label}${counts}`);
  const lines = sanitizeDisplay(thought).split(/\r\n|\r|\n/);
  const wrapWidth = Math.max(
    4,
    Math.min(
      MAX_BOX_TEXT_WIDTH,
      Math.max(
        strWidth(visibleHeader),
        ...lines.map((line) => (line.length ? strWidth(line) : 0))
      )
    )
  );
  const headerTextsRaw = (() => {
    const maxChars = MAX_BOX_ROWS * wrapWidth + 1;
    const cut = truncateByWidth(visibleHeader, maxChars * 2).slice(0, maxChars);
    const rows = [];
    for (const chunk of [cut]) rows.push(...wrapByWidth(chunk, wrapWidth));
    return rows;
  })();
  const headerTexts = headerTextsRaw;
  if (headerTexts.length > MAX_BOX_ROWS) {
    headerTexts.length = MAX_BOX_ROWS - 1;
    const shown = strWidth(headerTexts.join(''));
    headerTexts.push(`… ${strWidth(visibleHeader) - shown} more columns not shown`);
  }
  const texts = [];
  let whole = 0;
  for (const line of lines) {
    const wrapped = wrapByWidth(line, wrapWidth);
    const room = MAX_BOX_ROWS - headerTexts.length - texts.length;
    texts.push(...wrapped.slice(0, room));
    if (wrapped.length > room) break;
    whole++;
  }
  const hidden = lines.length - whole;
  const summary = hidden > 0 ? `… ${hidden} more line${hidden === 1 ? '' : 's'} not shown` : '';
  if (summary) texts.push(summary);
  const width = Math.max(wrapWidth, strWidth(summary));
  const border = '─'.repeat(width + 2);
  const row = (text) => `│ ${padTo(text, width)} │`;
  const headerRows = headerTexts.map((text, i) =>
    i === 0 ? row(text).replace(label, colour(label)) : row(text)
  );
  const rows = texts.map(row);

  return `\n┌${border}┐\n${headerRows.join('\n')}\n├${border}┤\n${rows.join('\n')}\n└${border}┘`;
}

function processThought(state, input, opts) {
  if (input.thoughtNumber > input.totalThoughts) {
    input.totalThoughts = input.thoughtNumber;
  }

  if (!opts.quiet) {
    console.error(formatThought(input));
  }

  state.thoughts.push(input);

  if (input.branchFromThought && input.branchId) {
    if (!Object.prototype.hasOwnProperty.call(state.branches, input.branchId)) {
      state.branches[input.branchId] = [];
    }
    state.branches[input.branchId].push(input);
  }

  if (state.thoughts.length > state.maxHistory) {
    const excess = state.thoughts.length - state.maxHistory;
    const removed = state.thoughts.splice(0, excess);
    const removedByBranch = new Map();
    for (const oldest of removed) {
      if (oldest.branchFromThought && oldest.branchId) {
        removedByBranch.set(oldest.branchId, (removedByBranch.get(oldest.branchId) || 0) + 1);
      }
    }
    for (const [id, n] of removedByBranch) {
      const branch = state.branches[id];
      if (branch) {
        branch.splice(0, n);
        if (branch.length === 0) delete state.branches[id];
      }
    }
  }

  return {
    thoughtNumber: input.thoughtNumber,
    totalThoughts: input.totalThoughts,
    nextThoughtNeeded: input.nextThoughtNeeded,
    branches: Object.keys(state.branches),
    thoughtHistoryLength: state.thoughts.length,
  };
}

/* ---------- session file ---------- */

const SESSION_VERSION = 1;

function defaultFile() {
  return process.env.STHINK_FILE || path.join(process.cwd(), '.sthink.json');
}

function resolveTarget(file) {
  // Resolve symlinks first (R2): a renamed-onto-symlink would otherwise
  // replace the link with a regular file and never update the real target.
  let target = path.resolve(file);
  try {
    const st = fs.lstatSync(target);
    if (st.isSymbolicLink()) {
      const resolved = fs.realpathSync(target);
      const rst = fs.statSync(resolved);
      if (rst.isDirectory()) throw new SessionError(`session path is a directory: ${file}`);
      return resolved;
    }
    if (st.isDirectory()) throw new SessionError(`session path is a directory: ${file}`);
  } catch (err) {
    if (err instanceof UsageError || err instanceof SessionError) throw err;
    if (err.code !== 'ENOENT') throw err;
  }
  return target;
}

function isThoughtRecord(t) {
  return (
    t !== null &&
    typeof t === 'object' &&
    !Array.isArray(t) &&
    typeof t.thought === 'string' &&
    typeof t.thoughtNumber === 'number' &&
    Number.isSafeInteger(t.thoughtNumber) &&
    t.thoughtNumber >= 1 &&
    typeof t.totalThoughts === 'number' &&
    Number.isSafeInteger(t.totalThoughts) &&
    t.totalThoughts >= 1 &&
    typeof t.nextThoughtNeeded === 'boolean' &&
    (t.isRevision === undefined || typeof t.isRevision === 'boolean') &&
    (t.revisesThought === undefined ||
      (typeof t.revisesThought === 'number' &&
        Number.isSafeInteger(t.revisesThought) &&
        t.revisesThought >= 1)) &&
    (t.branchFromThought === undefined ||
      (typeof t.branchFromThought === 'number' &&
        Number.isSafeInteger(t.branchFromThought) &&
        t.branchFromThought >= 1)) &&
    (t.branchId === undefined || typeof t.branchId === 'string') &&
    (t.needsMoreThoughts === undefined || typeof t.needsMoreThoughts === 'boolean')
  );
}

class SessionError extends Error {}

// Refuses anything that is not recognisably a sthink session file, so a
// corrupt file (B2) or an unrelated JSON file (B3) is never silently
// wiped. Missing files are fine (fresh session).
function loadState(file) {
  const target = resolveTarget(file);
  let raw;
  try {
    raw = fs.readFileSync(target, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { thoughts: [], branches: Object.create(null) };
    throw err;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new SessionError(
      `session file is corrupt (invalid JSON), refusing to overwrite: ${file}\n` +
        'Back it up or delete it, then retry.'
    );
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new SessionError(`not a sthink session file (expected an object): ${file}`);
  }
  if (!Array.isArray(data.thoughts)) {
    throw new SessionError(
      (data.thoughts === undefined ? 'not a sthink session file (no "thoughts" array)' : 'session file has invalid "thoughts" (expected an array)') +
        `: ${file}`
    );
  }
  if (data.version !== undefined && data.version !== SESSION_VERSION) {
    throw new SessionError(`unsupported session version ${JSON.stringify(data.version)}: ${file}`);
  }
  for (let i = 0; i < data.thoughts.length; i++) {
    if (!isThoughtRecord(data.thoughts[i])) {
      throw new SessionError(`session file has invalid thought record at index ${i}: ${file}`);
    }
  }
  const branches = Object.create(null);
  for (const t of data.thoughts) {
    if (t.branchFromThought && t.branchId) {
      if (!Object.prototype.hasOwnProperty.call(branches, t.branchId)) branches[t.branchId] = [];
      branches[t.branchId].push(t);
    }
  }
  return { thoughts: data.thoughts, branches };
}

function lockPathFor(target) {
  return `${target}.lock`;
}

function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err.code === 'ESRCH') return false;
    if (err.code === 'EPERM') return true;
    return true;
  }
}

function readLock(target) {
  try {
    const raw = fs.readFileSync(lockPathFor(target), 'utf8');
    const data = JSON.parse(raw);
    if (data && Number.isSafeInteger(data.pid) && data.pid > 0 && typeof data.time === 'number') {
      return data;
    }
    return { pid: 0, time: 0 };
  } catch {
    return null;
  }
}

// Exclusive cross-process lock with stale detection (R4). A <file>.lock left
// by a killed process is reclaimed when its owner PID is gone (or after a
// 30s fallback), so later calls do not hang; two live writers never enter.
function acquireLock(target, timeoutMs = 10000) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const lockPath = lockPathFor(target);
  const payload = JSON.stringify({ pid: process.pid, time: Date.now() }) + '\n';
  const start = Date.now();
  const staleAfterMs = 30000;
  for (;;) {
    try {
      fs.writeFileSync(lockPath, payload, { flag: 'wx' });
      return () => {
        try {
          if (fs.readFileSync(lockPath, 'utf8') === payload) fs.unlinkSync(lockPath);
        } catch {}
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    const info = readLock(target);
    const now = Date.now();
    const stale =
      !info || !pidAlive(info.pid) || now - info.time > staleAfterMs || now - info.time < -staleAfterMs;
    if (stale) {
      try {
        if (!info || fs.readFileSync(lockPath, 'utf8') === JSON.stringify(info) + '\n') {
          fs.unlinkSync(lockPath);
        }
        continue;
      } catch {}
    }
    if (now - start >= timeoutMs) {
      throw new SessionError(`timed out waiting for session lock: ${lockPath}`);
    }
    const waitMs = Math.min(50 + Math.random() * 50, Math.max(0, timeoutMs - (now - start)));
    const end = Date.now() + waitMs;
    while (Date.now() < end) {
      // Short busy-wait keeps this zero-dependency (no atomics/timers);
      // ~50ms slices are cheap relative to process spawn cost.
    }
  }
}

function saveState(file, state) {
  const target = resolveTarget(file);
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  // Preserve existing file mode (R3): private 0600 notes must stay private.
  let mode = 0o644 & ~process.umask();
  try {
    mode = fs.statSync(target).mode & 0o777;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const tmp = path.join(
    dir,
    `.sthink.${process.pid}.${Date.now()}.${Math.floor(Math.random() * 1e9)}.tmp`
  );
  fs.writeFileSync(tmp, JSON.stringify({ version: SESSION_VERSION, thoughts: state.thoughts }, null, 2) + '\n', { mode });
  try {
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

/* ---------- arg parsing ---------- */

function parseArgs(argv) {
  const o = {
    command: null,
    thoughtParts: [],
    thought: null,
    thoughtFromDashDash: false,
    thoughtFromEq: false,
    number: null,
    total: null,
    next: null,
    done: false,
    revise: null,
    branchFrom: null,
    branchId: null,
    more: false,
    file: null,
    quiet: (process.env.DISABLE_THOUGHT_LOGGING || '').toLowerCase() === 'true',
    json: false,
  };

  const takeValue = (i, flag, allowEmpty) => {
    const v = argv[i + 1];
    if (v === undefined || looksLikeFlag(v)) throw new UsageError(`${flag} needs a value`);
    if (!allowEmpty && v === '') throw new UsageError(`${flag} needs a non-empty value`);
    return v;
  };

  const takeEqOrNext = (i, flag, name, v) => {
    if (o[name] !== null) throw new UsageError(`${flag} given more than once`);
    if (v !== null) {
      if (v === '') throw new UsageError(`${flag} needs a non-empty value`);
      o[name] = v;
      return i;
    }
    o[name] = takeValue(i, flag, false);
    return i + 1;
  };

  const COMMANDS = new Set(['think', 'show', 'log', 'history', 'branches', 'status', 'clear', 'reset']);
  const normalize = (c) => (c === 'log' || c === 'history' ? 'show' : c === 'reset' ? 'clear' : c);

  const rejectValue = (flag, v) => {
    if (v !== null) throw new UsageError(`${flag} takes no value`);
  };

  let endOfFlags = false;
  let i = 0;
  for (; i < argv.length; i++) {
    let a = argv[i];

    // Only split on = when the left side is a known value-flag (R1): text
    // like "--max retries=3 is wrong" must survive whole.
    const KNOWN_EQ_FLAGS = new Set(['--thought', '--number', '--total', '--revise', '--branch-from', '--branch-id', '--file']);
    let v = null;
    const hadEq = !endOfFlags && a.startsWith('--') && a.indexOf('=') !== -1 && KNOWN_EQ_FLAGS.has(a.slice(0, a.indexOf('=')));
    if (hadEq) {
      v = a.slice(a.indexOf('=') + 1);
      a = a.slice(0, a.indexOf('='));
    }

    if (endOfFlags) {
      o.thoughtParts.push(argv[i]);
      o.thoughtFromDashDash = true;
      continue;
    }

    if (a === '--') {
      endOfFlags = true;
      continue;
    }

    if (!a.startsWith('-') || a === '-') {
      const maybe = a.toLowerCase();
      if (COMMANDS.has(maybe)) {
        // Explicit "think" is sticky: everything after it is thought text.
        if (o.command === 'think') {
          o.thoughtParts.push(argv[i]);
          continue;
        }
        if (o.command !== null) throw new UsageError(`unexpected extra command: ${a}`);
        o.command = normalize(maybe);
        continue;
      }
      o.thoughtParts.push(argv[i]);
      continue;
    }

    if (!looksLikeFlag(a)) {
      o.thoughtParts.push(argv[i]);
      continue;
    }

    switch (a) {
      case '--thought':
      case '-t':
        if (v !== null) {
          if (o.thought !== null) throw new UsageError(`${a} given more than once`);
          if (v === '') throw new UsageError(`${a} needs a non-empty value`);
          o.thought = v;
          o.thoughtFromEq = true;
        } else {
          if (o.thought !== null) throw new UsageError(`${a} given more than once`);
          o.thought = takeValue(i, a, false);
          i++;
        }
        break;
      case '--number':
      case '-n':
        i = takeEqOrNext(i, a, 'number', v);
        break;
      case '--total':
      case '-T':
        i = takeEqOrNext(i, a, 'total', v);
        break;
      case '--next':
        rejectValue('--next', v);
        if (o.done) throw new UsageError('--next contradicts --done (use one)');
        if (o.next === false) throw new UsageError('--next contradicts --no-next');
        o.next = true;
        break;
      case '--no-next':
        rejectValue('--no-next', v);
        if (o.done) throw new UsageError('--no-next contradicts --done (use one)');
        if (o.next === true) throw new UsageError('--next contradicts --no-next');
        o.next = false;
        break;
      case '--done':
        rejectValue('--done', v);
        if (o.done) throw new UsageError('--done given more than once');
        if (o.next !== null) throw new UsageError('--done contradicts --next/--no-next (use one)');
        o.done = true;
        break;
      case '--revise':
      case '-r':
        i = takeEqOrNext(i, a, 'revise', v);
        break;
      case '--branch-from':
        i = takeEqOrNext(i, a, 'branchFrom', v);
        break;
      case '--branch-id':
        i = takeEqOrNext(i, a, 'branchId', v);
        break;
      case '--more':
        rejectValue('--more', v);
        o.more = true;
        break;
      case '--file':
      case '-f':
        i = takeEqOrNext(i, a, 'file', v);
        break;
      case '--quiet':
      case '-q':
        rejectValue(a, v);
        o.quiet = true;
        break;
      case '--no-color':
        rejectValue('--no-color', v);
        useColor = false;
        break;
      case '--json':
      case '-j':
        rejectValue(a, v);
        o.json = true;
        break;
      case '--help':
      case '-h':
        rejectValue(a, v);
        o.command = 'help';
        break;
      case '--version':
      case '-v':
        rejectValue(a, v);
        o.command = 'version';
        break;
      default:
        if (a.startsWith('-')) throw new UsageError(`unknown flag: ${a}`);
        o.thoughtParts.push(a);
    }
  }
  if (o.command === null && o.thought === null && o.thoughtParts.length >= 1) {
    const [first, ...rest] = o.thoughtParts;
    const maybe = first.toLowerCase();
    // Leading-position command recognition: bare "sthink show" must keep
    // working (B4), a near-miss ("shwo") gets a suggestion (B5), but an
    // ordinary English word that happens to equal a command ("logs",
    // "think", "status", ...) must still record as a thought unless it is
    // clearly meant as a command. Rule: a bare/leading command word counts
    // as a command when it is followed by flags/options (rest contains a
    // flag) or when the whole invocation is exactly that word AND a flag
    // was given (e.g. "sthink status -q"); "sthink show" with no flags at
    // all is the plain command. Single ordinary words with no flags stay
    // thoughts; use "sthink think <word>" to force-record, or add any flag
    // to force the command reading.
    if (!o.thoughtFromDashDash && !o.thoughtFromEq && COMMAND_SET.has(maybe)) {
      const hasFlag = argv.some((x) => looksLikeFlag(x));
      const forceWords = new Set(['clear', 'reset', 'branches', 'show', 'status']);
      if (rest.length === 0) {
        if (hasFlag || forceWords.has(maybe)) {
          o.command = normalize(maybe);
          o.thoughtParts = [];
        }
      } else {
        o.command = normalize(maybe);
        o.thoughtParts = rest;
      }
    } else if (!o.thoughtFromDashDash && !o.thoughtFromEq && o.thoughtParts.length === 1) {
      const suggestion = suggestCommand(first);
      if (suggestion) {
        throw new UsageError(`unknown command "${first}" — did you mean "${suggestion}"? (to record it as a thought, use: sthink think "${first}")`);
      }
    }
  }
  return o;
}

class UsageError extends Error {}

const KNOWN_COMMANDS = ['think', 'show', 'branches', 'status', 'clear'];
const COMMAND_SET = new Set([...KNOWN_COMMANDS, 'log', 'history', 'reset']);

function suggestCommand(word) {
  if (/[^A-Za-z]/.test(word)) return null;
  const lower = word.toLowerCase();
  let best = null;
  let bestD = Infinity;
  for (const c of KNOWN_COMMANDS) {
    if (lower === c) return null;
    const d = damerau(lower, c);
    const threshold = c.length <= 4 ? 1 : 2;
    if (d <= threshold && d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

/* ---------- validation ---------- */

function toPosInt(value, name) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new UsageError(`${name} must be a positive integer, got "${value}"`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new UsageError(`${name} must be a positive integer, got "${value}"`);
  return n;
}

function buildInput(o, state) {
  const raw = o.thought ?? (o.thoughtParts.length ? o.thoughtParts.join(' ') : null);
  // B15: reject thoughts that are blank.
  const thought = raw === null ? null : raw.trim();
  if (!thought) throw new UsageError('no thought given — pass text, --thought, or pipe via stdin');
  if (o.done && o.next !== null) throw new UsageError('--done contradicts --next/--no-next (use one)');

  const last = state.thoughts[state.thoughts.length - 1];
  const thoughtNumber = o.number !== null ? toPosInt(o.number, '--number') : last ? last.thoughtNumber + 1 : 1;
  let totalThoughts;
  if (o.total !== null) totalThoughts = toPosInt(o.total, '--total');
  else if (last) totalThoughts = last.totalThoughts;
  else totalThoughts = thoughtNumber;

  const known = new Set(state.thoughts.map((t) => t.thoughtNumber));
  const input = {
    thought,
    thoughtNumber,
    totalThoughts,
    nextThoughtNeeded: o.done ? false : o.next !== null ? o.next : true,
  };
  if (o.revise !== null) {
    const n = toPosInt(o.revise, '--revise');
    if (!known.has(n)) throw new UsageError(`--revise ${n}: no such thought (session has ${state.thoughts.length} thought${state.thoughts.length === 1 ? '' : 's'})`);
    input.isRevision = true;
    input.revisesThought = n;
  }
  if (o.branchFrom !== null) {
    const n = toPosInt(o.branchFrom, '--branch-from');
    if (!known.has(n)) throw new UsageError(`--branch-from ${n}: no such thought (session has ${state.thoughts.length} thought${state.thoughts.length === 1 ? '' : 's'})`);
    input.branchFromThought = n;
  }
  if (o.branchId !== null) {
    if (o.branchId === '') throw new UsageError('--branch-id needs a non-empty value');
    input.branchId = o.branchId;
  }
  if (o.branchFrom !== null && o.branchId === null) {
    throw new UsageError('--branch-from needs --branch-id to record a branch');
  }
  if (o.branchId !== null && o.branchFrom === null) {
    const ids = new Set(state.thoughts.filter((t) => t.branchId).map((t) => t.branchId));
    if (!ids.has(o.branchId)) {
      throw new UsageError(`--branch-id "${o.branchId}" is new — pass --branch-from N to start it`);
    }
    input.branchFromThought = state.thoughts.filter((t) => t.branchId === o.branchId).map((t) => t.branchFromThought ?? t.thoughtNumber).pop();
  }
  if (o.more) input.needsMoreThoughts = true;
  return input;
}

/* ---------- commands ---------- */

function cmdThink(o, file) {
  const target = resolveTarget(file);
  const release = acquireLock(target);
  try {
    const state = loadState(target);
    state.maxHistory = readMaxThoughtHistory();
    const input = buildInput(o, state);
    const result = processThought(state, input, o);
    saveState(target, state);
    console.log(JSON.stringify(result, null, 2));
    if (!o.quiet) {
      if (result.nextThoughtNeeded) {
        console.error(
          '---\nPROTOCOL: one sthink call = one thought. Reason in your own context next,\nthen make exactly ONE more sthink call. Never chain calls with && or ;.\n---'
        );
      } else {
        console.error('---\nSession complete. No further thoughts needed.\n---');
      }
    }
  } finally {
    release();
  }
}

function rejectThinkFlags(o, command) {
  const bad = [];
  if (o.thought !== null) bad.push('--thought');
  if (o.thoughtParts.length) bad.push('thought text');
  if (o.number !== null) bad.push('--number');
  if (o.total !== null) bad.push('--total');
  if (o.next !== null) bad.push('--next/--no-next');
  if (o.done) bad.push('--done');
  if (o.revise !== null) bad.push('--revise');
  if (o.branchFrom !== null) bad.push('--branch-from');
  if (o.branchId !== null) bad.push('--branch-id');
  if (o.more) bad.push('--more');
  if (bad.length) throw new UsageError(`${command} takes no thought options (got ${bad.join(', ')})`);
}

function cmdShow(o, file) {
  rejectThinkFlags(o, 'show');
  const { thoughts } = loadState(file);
  if (o.json) {
    console.log(JSON.stringify(thoughts, null, 2));
    return;
  }
  if (thoughts.length === 0) {
    console.log('No thoughts yet in ' + file);
    return;
  }
  for (const t of thoughts) {
    const first = sanitizeDisplay(t.thought).split(/\r\n|\r|\n/)[0];
    const shown = truncateByWidth(first, 120);
    let tag = '💭';
    if (t.isRevision) tag = `🔄 (revises #${t.revisesThought ?? '?'})`;
    else if (t.branchFromThought) tag = `🌿 (branch '${sanitizeDisplay(t.branchId ?? '?').replace(/'/g, "\\'")}' from #${t.branchFromThought})`;
    console.log(`#${t.thoughtNumber}/${t.totalThoughts} ${tag} ${shown}${strWidth(first) > 120 ? '…' : ''}`);
  }
}

function cmdBranches(o, file) {
  rejectThinkFlags(o, 'branches');
  const { thoughts } = loadState(file);
  const map = Object.create(null);
  for (const t of thoughts) {
    if (t.branchFromThought && t.branchId) {
      if (!Object.prototype.hasOwnProperty.call(map, t.branchId)) map[t.branchId] = [];
      map[t.branchId].push(t);
    }
  }
  if (o.json) {
    const counts = Object.create(null);
    for (const k of Object.keys(map)) counts[k] = map[k].length;
    console.log(JSON.stringify(counts, null, 2));
    return;
  }
  const ids = Object.keys(map);
  if (ids.length === 0) {
    console.log('No branches yet.');
    return;
  }
  for (const id of ids) console.log(`${sanitizeDisplay(id)} (${map[id].length} thought${map[id].length === 1 ? '' : 's'})`);
}

function cmdStatus(o, file) {
  rejectThinkFlags(o, 'status');
  const { thoughts } = loadState(file);
  const last = thoughts[thoughts.length - 1] || null;
  const seen = new Set();
  const branches = [];
  for (const t of thoughts) {
    if (t.branchId && !seen.has(t.branchId)) {
      seen.add(t.branchId);
      branches.push(t.branchId);
    }
  }
  console.log(
    JSON.stringify(
      {
        file,
        thoughtHistoryLength: thoughts.length,
        branches,
        lastThoughtNumber: last ? last.thoughtNumber : 0,
        lastTotal: last ? last.totalThoughts : 0,
        nextThoughtNeeded: last ? last.nextThoughtNeeded : false,
        lastThought: last ? last.thought : null,
      },
      null,
      2
    )
  );
}

function cmdClear(o, file) {
  rejectThinkFlags(o, 'clear');
  const target = resolveTarget(file);
  const release = acquireLock(target);
  try {
    // Load first so non-session files are refused (B3), never wiped.
    const { thoughts } = loadState(target);
    saveState(target, { thoughts: [], branches: Object.create(null) });
    console.log(`Cleared ${thoughts.length} thought${thoughts.length === 1 ? '' : 's'} (${file}).`);
  } finally {
    release();
  }
}

function help() {
  console.log(`sthink v${getVersion()} — sequential thinking on the command line.

USAGE
  sthink "thought text" [options]     record one thinking step (default command)
  sthink think "text" [options]       same as above (explicit; use for words
                                      like "show" that are also commands)
  sthink show [--json]                list recorded thoughts
  sthink branches [--json]            list branches
  sthink status                       JSON summary (for resuming)
  sthink clear                        wipe the session file
  sthink -- "text starting with -"    record text starting with a dash
  echo "..." | sthink [options]       read the thought from stdin

THINK OPTIONS
  -t, --thought TEXT     thought text (alternative to positional arg)
  -n, --number N         thought number, plain decimal digits (default: last + 1)
  -T, --total N          estimated total, plain decimal digits (default: previous total)
      --next / --no-next whether another step is needed (default: yes; pick one)
      --done             shorthand for --no-next (thinking complete; no value)
  -r, --revise N         mark as revision of existing thought N
      --branch-from N    branching point: must name an existing thought number
      --branch-id ID     branch identifier (required with --branch-from;
                         a new ID always needs --branch-from, an existing ID
                         alone continues that branch)
      --more             flag that even more thoughts are needed

GLOBAL OPTIONS
  -f, --file PATH        session file (default: $STHINK_FILE or ./.sthink.json)
  -q, --quiet            hide the thought box (stderr)
  -j, --json             JSON output (for show/branches)
      --no-color         disable colours
  -h, --help             this help
  -v, --version          version

BEHAVIOUR
  Stdout is clean JSON (think result, show/branches list, status summary);
  the pretty thought box and all messages go to stderr.
  A bare word that looks like a mistyped command (e.g. "shwo") is rejected
  with a suggestion — use: sthink think "shwo" to record it literally.
  Extra words after show/branches/status/clear are a usage error.
  A corrupt, non-session, or invalid session file is never overwritten:
  the command fails and the file is left untouched.
  Parallel invocations are serialized with a lock; a stale lock left by a
  dead process is reclaimed automatically.

ENV
  STHINK_FILE            default session file
  MAX_THOUGHT_HISTORY    cap on retained thoughts, positive integer (default 1000)
  DISABLE_THOUGHT_LOGGING=true  same as --quiet
  NO_COLOR               disable colours

EXIT CODES
  0 success · 2 bad usage · 1 runtime error (I/O, corrupt session, lock timeout)

EXAMPLES
  sthink "Check auth flow for missing rate limits" -T 5
  sthink "Found it: login endpoint has no throttle" --revise 1
  sthink "Try OAuth instead of API keys" --branch-from 2 --branch-id oauth
  sthink "Done, fix is ready" --done
  sthink status
`);
}

/* ---------- main ---------- */

function readStdin(firstByteMs = 300) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve(null);
    let data = '';
    let settled = false;
    let firstTimer;
    const cleanup = () => {
      clearTimeout(firstTimer);
      process.stdin.removeAllListeners('data');
      process.stdin.removeAllListeners('end');
      process.stdin.removeAllListeners('error');
      try {
        process.stdin.pause();
      } catch {}
    };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    // B16: agent harnesses often leave stdin open with no bytes. Fail fast
    // instead of hanging forever; once bytes arrive, wait for EOF so
    // slow-but-real input is never cut off.
    firstTimer = setTimeout(() => finish(null), firstByteMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      if (settled) return;
      clearTimeout(firstTimer);
      data += c;
    });
    process.stdin.on('end', () => {
      if (settled) return;
      finish(data !== '' ? data.replace(/[\r\n]+$/, '') : null);
    });
    process.stdin.on('error', () => finish(null));
    try {
      process.stdin.resume();
    } catch {
      finish(null);
    }
  });
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}\nRun: sthink --help`);
    process.exit(2);
  }

  if (o.command === 'help') return help();
  if (o.command === 'version') return console.log(getVersion());

  const file = o.file || defaultFile();

  const usageFail = (message) => {
    console.error(`Error: ${message}\nRun: sthink --help`);
    process.exit(2);
  };

  if (!['help', 'version', null, 'think'].includes(o.command)) {
    const extra = o.thoughtParts.length ? `unexpected text after ${o.command}: "${o.thoughtParts.join(' ')}"` : null;
    if (extra) usageFail(extra);
  }

  try {
    switch (o.command) {
      case 'show':
        return cmdShow(o, file);
      case 'branches':
        return cmdBranches(o, file);
      case 'status':
        return cmdStatus(o, file);
      case 'clear':
        return cmdClear(o, file);
      default: {
        if (!o.thought && o.thoughtParts.length === 0) {
          const piped = await readStdin();
          if (piped) {
            o.thought = piped;
            o.thoughtFromDashDash = true;
          } else if (!process.stdin.isTTY) {
            usageFail('no thought given — pass text, --thought, or pipe via stdin (stdin is open but empty)');
          }
        }
        return cmdThink(o, file);
      }
    }
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`Error: ${err.message}\nRun: sthink --help`);
      process.exit(2);
    }
    if (err instanceof SessionError) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
