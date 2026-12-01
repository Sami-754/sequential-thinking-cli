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

function wrapRow(text, width) {
  const rows = [];
  let start = 0;
  do {
    let end = Math.min(start + width, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && end - start > 1 && last >= 0xd800 && last <= 0xdbff) {
      end -= 1;
    }
    rows.push(text.slice(start, end));
    start = end;
  } while (start < text.length);
  return rows;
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
  const visibleHeader = `${label}${counts}`;
  const lines = thought.split(/\r\n|\r|\n/);
  const wrapWidth = Math.min(
    MAX_BOX_TEXT_WIDTH,
    lines.reduce((widest, line) => Math.max(widest, line.length), visibleHeader.length)
  );
  const headerTexts = wrapRow(visibleHeader.slice(0, MAX_BOX_ROWS * wrapWidth + 1), wrapWidth);
  if (headerTexts.length > MAX_BOX_ROWS) {
    headerTexts.length = MAX_BOX_ROWS - 1;
    const shown = headerTexts.reduce((n, text) => n + text.length, 0);
    headerTexts.push(`… ${visibleHeader.length - shown} more characters not shown`);
  }
  const texts = [];
  let whole = 0;
  for (const line of lines) {
    const wrapped = wrapRow(line, wrapWidth);
    const room = MAX_BOX_ROWS - headerTexts.length - texts.length;
    texts.push(...wrapped.slice(0, room));
    if (wrapped.length > room) break;
    whole++;
  }
  const hidden = lines.length - whole;
  const summary = hidden > 0 ? `… ${hidden} more line${hidden === 1 ? '' : 's'} not shown` : '';
  if (summary) texts.push(summary);
  const width = Math.max(wrapWidth, summary.length);
  const border = '─'.repeat(width + 4);
  const row = (text) => `│ ${text.padEnd(border.length - 2)} │`;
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
    if (!state.branches[input.branchId]) state.branches[input.branchId] = [];
    state.branches[input.branchId].push(input);
  }

  if (state.thoughts.length > state.maxHistory) {
    const [oldest] = state.thoughts.splice(0, 1);
    if (oldest.branchFromThought && oldest.branchId) {
      const branch = state.branches[oldest.branchId];
      if (branch) {
        branch.shift();
        if (branch.length === 0) delete state.branches[oldest.branchId];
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

function defaultFile() {
  return process.env.STHINK_FILE || path.join(process.cwd(), '.sthink.json');
}

function loadState(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    if (!Array.isArray(data.thoughts)) throw new Error('bad session file');
    const branches =
      data.branches && typeof data.branches === 'object' ? data.branches : Object.create(null);
    return { thoughts: data.thoughts, branches };
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof SyntaxError || err.message === 'bad session file') {
      return { thoughts: [], branches: Object.create(null) };
    }
    throw err;
  }
}

function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, thoughts: state.thoughts }, null, 2) + '\n');
}

/* ---------- arg parsing ---------- */

function parseArgs(argv) {
  const out = {
    command: null,
    thoughtParts: [],
    thought: null,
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

  const takeValue = (i, flag) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('-')) throw new UsageError(`${flag} needs a value`);
    return v;
  };

  let i = 0;
  if (argv.length > 0 && !argv[0].startsWith('-')) {
    const maybe = argv[0].toLowerCase();
    if (['think', 'show', 'log', 'history', 'branches', 'status', 'clear', 'reset'].includes(maybe)) {
      out.command = maybe === 'log' || maybe === 'history' ? 'show' : maybe === 'reset' ? 'clear' : maybe;
      i = 1;
    }
  }

  for (; i < argv.length; i++) {
    let a = argv[i];
    let v = null;
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq !== -1) {
      v = a.slice(eq + 1);
      a = a.slice(0, eq);
    }
    switch (a) {
      case '--thought':
      case '-t':
        out.thought = v ?? takeValue(i, a);
        if (v === null || v === undefined) i++;
        break;
      case '--number':
      case '-n':
        out.number = v ?? takeValue(i, a);
        if (v === null || v === undefined) i++;
        break;
      case '--total':
      case '-T':
        out.total = v ?? takeValue(i, a);
        if (v === null || v === undefined) i++;
        break;
      case '--next':
        out.next = true;
        break;
      case '--no-next':
        out.next = false;
        break;
      case '--done':
        out.done = true;
        break;
      case '--revise':
      case '-r':
        out.revise = v ?? takeValue(i, a);
        if (v === null || v === undefined) i++;
        break;
      case '--branch-from':
        out.branchFrom = v ?? takeValue(i, a);
        if (v === null || v === undefined) i++;
        break;
      case '--branch-id':
        out.branchId = v ?? takeValue(i, a);
        if (v === null || v === undefined) i++;
        break;
      case '--more':
        out.more = true;
        break;
      case '--file':
      case '-f':
        out.file = v ?? takeValue(i, a);
        if (v === null || v === undefined) i++;
        break;
      case '--quiet':
      case '-q':
        out.quiet = true;
        break;
      case '--no-color':
        useColor = false;
        break;
      case '--json':
      case '-j':
        out.json = true;
        break;
      case '--help':
      case '-h':
        out.command = 'help';
        break;
      case '--version':
      case '-v':
        out.command = 'version';
        break;
      default:
        if (a.startsWith('-')) throw new UsageError(`unknown flag: ${a}`);
        out.thoughtParts.push(a);
    }
  }
  return out;
}

class UsageError extends Error {}

/* ---------- validation ---------- */

function toPosInt(value, name) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new UsageError(`${name} must be a positive integer, got "${value}"`);
  return n;
}

function buildInput(o, state) {
  const thought = o.thought ?? (o.thoughtParts.length ? o.thoughtParts.join(' ') : null);
  if (!thought) throw new UsageError('no thought given — pass text, --thought, or pipe via stdin');

  const last = state.thoughts[state.thoughts.length - 1];
  const thoughtNumber = o.number !== null ? toPosInt(o.number, '--number') : last ? last.thoughtNumber + 1 : 1;
  let totalThoughts;
  if (o.total !== null) totalThoughts = toPosInt(o.total, '--total');
  else if (last) totalThoughts = last.totalThoughts;
  else totalThoughts = thoughtNumber;

  const input = {
    thought,
    thoughtNumber,
    totalThoughts,
    nextThoughtNeeded: o.done ? false : o.next !== null ? o.next : true,
  };
  if (o.revise !== null) {
    input.isRevision = true;
    input.revisesThought = toPosInt(o.revise, '--revise');
  }
  if (o.branchFrom !== null) input.branchFromThought = toPosInt(o.branchFrom, '--branch-from');
  if (o.branchId !== null) input.branchId = o.branchId;
  if (o.branchFrom !== null && o.branchId === null) {
    throw new UsageError('--branch-from needs --branch-id to record a branch');
  }
  if (o.more) input.needsMoreThoughts = true;
  return input;
}

/* ---------- commands ---------- */

function cmdThink(o, file) {
  const state = loadState(file);
  state.maxHistory = readMaxThoughtHistory();
  const input = buildInput(o, state);
  const result = processThought(state, input, o);
  saveState(file, state);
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
}

function cmdShow(o, file) {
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
    const first = t.thought.split(/\r\n|\r|\n/)[0].slice(0, 120);
    let tag = '💭';
    if (t.isRevision) tag = `🔄 (revises #${t.revisesThought ?? '?'})`;
    else if (t.branchFromThought) tag = `🌿 (branch '${t.branchId ?? '?'}' from #${t.branchFromThought})`;
    console.log(`#${t.thoughtNumber}/${t.totalThoughts} ${tag} ${first}${t.thought.length > first.length ? '…' : ''}`);
  }
}

function cmdBranches(o, file) {
  const { thoughts } = loadState(file);
  const map = {};
  for (const t of thoughts) {
    if (t.branchFromThought && t.branchId) (map[t.branchId] ||= []).push(t);
  }
  if (o.json) {
    console.log(JSON.stringify(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.length])), null, 2));
    return;
  }
  const ids = Object.keys(map);
  if (ids.length === 0) {
    console.log('No branches yet.');
    return;
  }
  for (const id of ids) console.log(`${id} (${map[id].length} thought${map[id].length === 1 ? '' : 's'})`);
}

function cmdStatus(o, file) {
  const { thoughts } = loadState(file);
  const last = thoughts[thoughts.length - 1] || null;
  const branches = [...new Set(thoughts.filter((t) => t.branchId).map((t) => t.branchId))];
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
  const { thoughts } = loadState(file);
  saveState(file, { thoughts: [], branches: Object.create(null) });
  console.log(`Cleared ${thoughts.length} thought${thoughts.length === 1 ? '' : 's'} (${file}).`);
}

function help() {
  console.log(`sthink v${getVersion()} — sequential thinking on the command line.

USAGE
  sthink "thought text" [options]     record one thinking step (default command)
  sthink show [--json]                list recorded thoughts
  sthink branches [--json]            list branches
  sthink status                       JSON summary (for resuming)
  sthink clear                         wipe the session file
  echo "..." | sthink [options]       read the thought from stdin

THINK OPTIONS
  -t, --thought TEXT     thought text (alternative to positional arg)
  -n, --number N         thought number (default: last + 1)
  -T, --total N          estimated total (default: previous total)
      --next / --no-next whether another step is needed (default: yes)
      --done             shorthand for --no-next (thinking complete)
  -r, --revise N         mark as revision of thought N
      --branch-from N    branching point thought number
      --branch-id ID     branch identifier (required with --branch-from)
      --more             flag that even more thoughts are needed

GLOBAL OPTIONS
  -f, --file PATH        session file (default: $STHINK_FILE or ./.sthink.json)
  -q, --quiet            hide the thought box (stderr)
  -j, --json             JSON output (for show/branches)
      --no-color         disable colours
  -h, --help             this help
  -v, --version          version

ENV
  STHINK_FILE            default session file
  MAX_THOUGHT_HISTORY    cap on retained thoughts (default 1000)
  DISABLE_THOUGHT_LOGGING=true  same as --quiet
  NO_COLOR               disable colours

EXAMPLES
  sthink "Check auth flow for missing rate limits" -T 5
  sthink "Found it: login endpoint has no throttle" --revise 1
  sthink "Try OAuth instead of API keys" --branch-from 2 --branch-id oauth
  sthink "Done, fix is ready" --done
  sthink status
`);
}

/* ---------- main ---------- */

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve(null);
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => resolve(data.trim() ? data : null));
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
          if (piped) o.thought = piped;
        }
        return cmdThink(o, file);
      }
    }
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`Error: ${err.message}\nRun: sthink --help`);
      process.exit(2);
    }
    console.log(JSON.stringify({ error: err.message, status: 'failed' }, null, 2));
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
