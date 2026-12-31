# The gate of a contribution

> Generated from [`.claude/rules/parallel-gates.md`](../../../.claude/rules/parallel-gates.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** to every task.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.
>
> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.

Code first, gate once at the end. A contribution is a lane: it runs the cheap checks, and the
maintainer runs the heavy gates, once, on an integration branch. Long form: `docs/architecture/parallel-gates.md`.

## The contract

- **While coding**, run only what you are working on: `bun test:e2e -- <file> --grep <ID>`, `bun test:unit <pattern>`. No
  `gates:lane`, whole `test:unit` or whole `check-drift.ts` between edits.
- **Once, when the code is finished**: `bun run gates:lane` in the background, and start no
  other; plus, for a change
  `e2e-scope.md`'s perf row names, `bun run perf:check --counts --shape <name> --wait`. After a red,
  fix it and re-run only what was red (the pass prints it). Never `bun run quality` or
  `bun test:e2e:domain`.
- A red that looks like load (a drift check reported **UNKNOWN**, a unit timeout): note it, re-run it
  alone once, at the end. UNKNOWN is never green, even on exit 0; still UNKNOWN, report it.
- The report, here the pull request, ends with `TOUCHED DOMAINS: <specs/ dirs>` or `none` (`bun test:e2e:domain --suggest`).
- DEC, ADR and spec ids come from `bun run ids:next`, never "my branch's highest plus one".

## Your branch and `main`

- Merge `main` INTO a branch only on a real need (a commit you depend on, a conflict to resolve
  before the landing), never because `main` moved.
- Gate your own diff, from its merge base (`gates:lane` measures it that way). A red that
  reproduces at the merge base is inherited: report it, do not fix it.

## How to wait

**Never write a loop that sleeps and checks**, on anything: a process, a log or output file, a port
(`until … sleep`, `while … sleep`; a hook denies it): it can run for days. Wait with a tool's
`--wait`, in the foreground, or as a background task whose completion re-invokes you.
