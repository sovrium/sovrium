# E2E scope: run by domain, never the whole suite

> Generated from [`.claude/rules/e2e-scope.md`](../../../.claude/rules/e2e-scope.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** to every task.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.
>
> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.

Run the specs a change reaches. Detail: `docs/architecture/e2e-scope.md`.

| When | Who | Command |
|---|---|---|
| Iterating | every agent, lanes too | `bun test:e2e -- <spec file> --grep <ID>` |
| End of a change, only if runtime behaviour changed | a solo agent | `bun test:e2e:domain <dir> --wait` per touched domain |
| End of any change | a solo agent; the maintainer, once | `bun run quality --wait` (change-scoped Smart E2E) |
| A read, island, write, navigation, automation, export, admission or SQL | the agent; the maintainer at the end | `bun run perf:check --counts [--shape <name>] --wait` |

A domain is a `specs/` directory without the prefix (`tables/views`); `--suggest` proposes them;
one over 60 `@regression` files is refused: pick a subdirectory it lists.

**Never:**

- `bun test:e2e` with no path, `bun test:e2e:regression`, `bun test:e2e:spec`, `bun test:all`
- `bun test:e2e -- specs` or `-- specs/<dir>` (a directory is a sweep: `test:e2e:domain`)
- Playwright called directly, or the `@perf` specs by hand
- setting `SOVRIUM_FULL_REGRESSION=1` yourself

`scripts/dev/e2e-run.ts` exits 2 on the script forms and a second `--`; a hook denies
the last two. Docs or tooling no spec runs: run nothing.
One E2E run per worktree: a second's teardown kills the first's servers.
