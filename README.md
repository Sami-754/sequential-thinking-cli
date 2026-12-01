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
sthink show [--json]                list recorded thoughts
sthink branches [--json]            list branches
sthink status                       JSON summary (for resuming)
sthink clear                        wipe the session file
echo "..." | sthink [options]       read the thought from stdin
```

### Think options

| Flag | Meaning |
| ---- | ------- |
| `-t, --thought TEXT` | thought text (alternative to positional arg) |
| `-n, --number N` | thought number (default: last + 1; auto-starts at 1) |
| `-T, --total N` | estimated total (default: previous total) |
| `--next` / `--no-next` | whether another step is needed (default: yes) |
| `--done` | shorthand for `--no-next` |
| `-r, --revise N` | mark as revision of thought N |
| `--branch-from N` + `--branch-id ID` | record on a branch off thought N |
| `--more` | flag that even more thoughts are needed |

### Global options / env

| Flag / env | Meaning |
| ---------- | ------- |
| `-f, --file PATH` / `$STHINK_FILE` | session file (default: `./.sthink.json`) |
| `-q, --quiet` / `DISABLE_THOUGHT_LOGGING=true` | hide the boxed log on stderr |
| `-j, --json` | JSON output for `show`/`branches` |
| `--no-color` / `NO_COLOR` | disable colours |
| `$MAX_THOUGHT_HISTORY` | cap on retained thoughts (default 1000) |

Stdout is always machine-readable JSON; the pretty thought box goes to stderr, so `result=$(sthink "...")` captures clean JSON while the human still sees the box.

## Using from AI agents

Drop this into your agent prompt or tool description:

> For multi-step reasoning, call `sthink` once per step: `sthink "<step>" -T <estimate> [-f session.json]`. Use `--revise N` to correct an earlier step, `--branch-from N --branch-id <id>` to explore an alternative, `--done` on the final step. Check `sthink status -f session.json` to resume.

Each call appends to the session file, so history survives across turns — unlike the in-memory MCP original.

## Differences from upstream

- **Persistence:** upstream keeps history in memory per connection; `sthink` keeps it in a JSON file shared across invocations.
- **No MCP protocol:** no JSON-RPC, no server to run — just a command.
- **No dependencies:** upstream needs `zod`, `chalk`, MCP SDKs; this needs only Node.

Box rendering, history bounding (`MAX_THOUGHT_HISTORY`), wide-character/emoji handling, and revision/branch semantics match upstream `lib.ts`.

## License

MIT — same as the upstream server this is ported from.
