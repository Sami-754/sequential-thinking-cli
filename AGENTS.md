# sthink protocol for AI agents

You have a `sthink` command. Use it for genuine multi-step reasoning.

## The one rule

**ONE sthink call = ONE thought. Then you MUST reason in your own context before the next call.**

- NEVER chain calls: no `&&`, no `;`, no batching, no "let me record thoughts 2-5".
- NEVER emit two sthink calls in the same turn without your own analysis between them.
- The correct loop is: call sthink once → read the result → think (your own tokens, weigh what you learned, decide what's next) → call sthink once more.

## Per call

Record ALL fields every time — full schema, no shortcuts:

```sh
sthink "<your current thinking step>" -n <num> -T <estimate> [--next|--done] [-r N | --branch-from N --branch-id ID] [--more] [-f session.json]
```

- First call of a session: pass `-T <estimate>` explicitly (the honest upfront guess).
- Every later call: re-state `-T` if your estimate changed, else omit (previous total carries over).
- `-n` auto-increments; pass it explicitly only for branching/revision clarity.
- `--next` is the default. End a session ONLY with `--done` when you are truly finished.
- Revision: `sthink "..." --revise <N>` — marks isRevision, revisesThought.
- Branch: `sthink "..." --branch-from <N> --branch-id <id>` — marks branchFromThought, branchId.
- After a revision/branch, your NEXT thought must engage with it before moving on.

## Resume

If context is unclear: `sthink status` first, then continue with `-n <last+1>`.

## Anti-patterns (forbidden)

- ❌ `sthink "a" && sthink "b" && sthink "c"` — blind dumping, not thinking.
- ❌ Recording a thought you haven't reasoned about yourself first.
- ❌ `--done` on a non-final thought to skip the loop.
- ❌ Omitting `-T` on the first call ("the tool will figure it out" — it won't).
