# sthink — Sequential Thinking CLI

Zero-dependency CLI port of the [Sequential Thinking MCP server](https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking) (`@modelcontextprotocol/server-sequential-thinking`, MIT) — structured step-by-step reasoning any AI (or human) can use through plain shell commands. No MCP host required.

The thinking logic (numbering, auto-bump of totals, revision/branch display, boxed stderr log, history bounding) is ported from upstream. The difference: thoughts persist to a JSON session file, so separate shell invocations build on each other — exactly what makes it usable from any agent loop.

## Install

Requires Node.js 18+.

```sh
git clone <this-repo>
cd sequential-thinking-cli
npm install -g .
```

This exposes two identical commands: `sthink` and `sequential-thinking`.

## Quick start

```sh
sthink "Check auth flow for missing rate limits" -T 5
sthink "Found it: login endpoint has no throttle" --revise 1
sthink "Try OAuth instead of API keys" --branch-from 2 --branch-id oauth
sthink "Done, fix is ready" --done
sthink status
sthink show
```

## Usage

```
sthink "thought text" [options]     record one thinking step (default command)
sthink think "text" [options]       same (explicit; use for words like "show")
sthink show [--json]                list recorded thoughts
sthink branches [--json]            list branches
sthink status                       JSON summary (for resuming)
sthink clear                        wipe the session file
sthink -- "text starting with -"    record text starting with a dash
echo "..." | sthink [options]       read the thought from stdin
```

### Think options

| Flag | Meaning |
| ---- | ------- |
| `-t, --thought TEXT` | thought text (alternative to positional arg) |
| `-n, --number N` | thought number, plain decimal digits only (default: last + 1; auto-starts at 1). `0x10`, `1e3` are rejected |
| `-T, --total N` | estimated total, plain decimal digits (default: previous total) |
| `--next` / `--no-next` | whether another step is needed (default: yes; pick one — both together is an error) |
| `--done` | shorthand for `--no-next` (takes no value: `--done=false` is an error) |
| `-r, --revise N` | mark as revision of thought N (N must exist, else exit 2 and the file is untouched) |
| `--branch-from N` + `--branch-id ID` | record on a branch off thought N (N must exist). A new ID always needs `--branch-from`; an existing ID alone continues that branch |
| `--more` | flag that even more thoughts are needed |

### Global options / env

| Flag / env | Meaning |
| ---------- | ------- |
| `-f, --file PATH` / `$STHINK_FILE` | session file (default: `./.sthink.json`). Empty values are rejected |
| `-q, --quiet` / `DISABLE_THOUGHT_LOGGING=true` | hide the boxed log on stderr |
| `-j, --json` | JSON output for `show`/`branches` |
| `--no-color` / `NO_COLOR` | disable colours |
| `$MAX_THOUGHT_HISTORY` | cap on retained thoughts, positive integer (default 1000). Lowering it trims to the newest N on the next write. Invalid values warn and use 1000 |

Stdout is always machine-readable JSON; the pretty thought box goes to stderr, so `result=$(sthink "...")` captures clean JSON while the human still sees the box.

### Behaviour worth knowing

- Commands work anywhere: `sthink -f s.json show`, `sthink -q status`.
- A bare near-miss (`sthink shwo`) is rejected with a `did you mean "show"?` hint; `sthink think shwo` records it literally. Ordinary one-word thoughts (`logs`) still record; bare `show`/`status`/`branches`/`clear` run the command.
- Extra words after `show`/`branches`/`status`/`clear` are a usage error (exit 2), not silently dropped.
- `show`, `branches`, `status`, `clear` reject think-only flags (`sthink status -n 5` exits 2).
- A corrupt session file, a non-session JSON file, or an invalid record fails with exit 1 and the file is left byte-for-byte untouched — nothing is ever silently wiped.
- Parallel calls are serialized with a lock file; a stale lock from a dead process is reclaimed automatically. Writes are atomic (temp file + rename), preserve the file's permission bits, and follow symlinks.
- An empty stdin (or a session path that is a directory, or an unreadable location) fails fast instead of hanging: stdin waits briefly for the first byte, then reads to EOF so slow-but-real piped input is never cut off.
- The box strips control characters and pads CJK-wide characters by terminal column width (zero-dependency approximation: CJK/emoji wide, combining marks zero-width; regional-indicator flag pairs and ZWJ sequences may be off by a column).
- Exit codes: 0 success, 2 bad usage, 1 runtime error.

## Running tests

```sh
npm test   # node:test suite, 50+ cases incl. 20- and 30-way parallel writes
```

## Using from AI agents

Drop this into your agent prompt or tool description:

> For multi-step reasoning, call `sthink` once per step: `sthink "<step>" -T <estimate> [-f session.json]`. Use `--revise N` to correct an earlier step, `--branch-from N --branch-id <id>` to explore an alternative, `--done` on the final step. Check `sthink status -f session.json` to resume.

Each call appends to the session file, so history survives across turns — unlike the in-memory MCP original.

## Differences from upstream

- **Persistence:** upstream keeps history in memory per connection; `sthink` keeps it in a JSON session file shared across invocations.
- **No MCP protocol:** no JSON-RPC, no server to run — just a command.
- **No dependencies:** upstream needs `zod`, `chalk`, MCP SDKs; this needs only Node.

Box rendering, history bounding (`MAX_THOUGHT_HISTORY`), wide-character/emoji handling, and revision/branch semantics match upstream `lib.ts` (wide-character width is a zero-dependency approximation — see note above).

## License

MIT — same as the upstream server this is ported from. See LICENSE (copyright holder and upstream attribution still to be filled in — see H3).
