# Phase 0 and Phase 5 detail

What is settled before any edit, and the one gate pass and the rollback after it. Record both with
the Phase 0 and Phase 5 blocks of [`output-template.md`](output-template.md); this file holds no
second copy of them.

**Contents:** 1. Find the bypasses (Step 0.1) · 2. Remove them · 3. Name the guards (Step 0.2) · 4. The one gate pass (Phase 5) · 5. A red, and rollback

## 1. Find the bypasses (Step 0.1)

A size, complexity or layer-boundary `eslint-disable` hides exactly the code an audit exists to find.
Remove them first, so Step 0.2 reports what they hid.

```bash
grep -rn "eslint-disable max-lines\|eslint-disable complexity\|eslint-disable max-statements\|eslint-disable max-lines-per-function\|eslint-disable max-depth\|eslint-disable max-params\|eslint-disable boundaries/element-types\|eslint-disable-next-line max-lines\|eslint-disable-next-line complexity\|eslint-disable-next-line max-statements\|eslint-disable-next-line max-lines-per-function\|eslint-disable-next-line max-depth\|eslint-disable-next-line max-params\|eslint-disable-next-line boundaries/element-types" <worktree>/src --include="*.ts" --include="*.tsx"
```

Use `-l` instead of `-n` for the file list. The pattern matches each rule name on its own, so a
multi-rule comment (`// eslint-disable-next-line max-lines-per-function, max-statements, complexity`)
is caught by whichever of its rules comes first; read the whole line before classifying it.

What it catches, by kind:

| Kind | Shape | What it usually hides |
| --- | --- | --- |
| File-level | `/* eslint-disable max-lines -- <reason> */` | a file over its line ceiling |
| Inline, one rule | `// eslint-disable-next-line max-statements` | one oversized or deep function |
| Inline, several rules | `// eslint-disable-next-line max-lines-per-function, max-statements, complexity -- TODO: …` | one function breaking several limits at once: the most severe kind |
| Layer bypass | `boundaries/element-types`, file-level or inline | a presentation or application file reaching infrastructure for behaviour |

A `-- TODO:` on the comment is a deferred refactor someone already knew about; quote it in the
finding.

## 2. Remove them

1. For each hit, delete the **comment line only**. Never touch the code beneath it in Step 0.1.
2. List each removal in the report: file, the rule set, the kind (file-level, inline single, inline
   multi, layer), and the TODO text if any.
3. Count them by kind for the breakdown line.
4. Expect `bun run lint <those files>` to fail at Step 0.2. Each failure is Phase 1.1 work: split the
   file, extract the function, flatten the nesting, or (for a layer bypass) move the behaviour behind
   an application port with the Live layer injected at the composition root. **The fix is never to put
   the comment back.**

Bypasses on other rules (an `@effect-diagnostics-next-line` with a stated reason, a data-loading
suppression baseline) are not stripped here. Drain a data-loading suppression baseline as you pass
through its files, per the agent prompt.

## 3. Name the guards (Step 0.2)

The baseline is the base itself: it was gated when it landed, so neither mode runs a gate pass before
the first edit (`.claude/rules/parallel-gates.md`). What Step 0.2 records
is the **guards**: the narrow checks that hold the behaviour of the code you are about to change, run
after each step of Phase 4.

| Code touched | Its guard |
| --- | --- |
| A file with a co-located unit test, or one a unit test imports | `bun test:unit <pattern>`, the pattern matching that test file |
| Behaviour a spec exercises (a route, a page, an island, an action) | `bun test:e2e -- <spec file> --grep <ID>`, the ids that reach it, not the whole file |
| A file a bypass was removed from | `bun run lint <paths>`, until the violation is fixed |
| Nothing covers it | say so in the plan; a coverage gap you cannot assess is a question for the user |

Never, in any mode: a bare `bun test:e2e`, `bun test:e2e -- specs`, a `specs/<dir>` positional,
`bun test:e2e:spec`, `bun test:e2e:regression`, `bun test:all`, `--grep @spec`, a direct Playwright
call, or `SOVRIUM_FULL_REGRESSION=1`. `@spec` tests are TDD specifications that may be red by design;
they are never a refactoring baseline.

## 4. The one gate pass (Phase 5)

Once, when the code is finished and committed:

| Mode | Commands |
| --- | --- |
| Lane (`GATE MODE: lane`) | `bun run gates:lane` (`--base <base>` when the brief names one), as a background task; past two passes on the machine it queues and starts by itself |
| Solo | `bun run quality --wait`, then `bun test:e2e:domain <dir> --wait` once per `specs/` directory the refactor touched |
| Solo, after a config change (ESLint, formatter, TypeScript) | add `--no-cache` to that quality run: ESLint's per-file cache cannot see a cross-file type change |

Picking the domain: the `specs/` directories whose specs exercise the code changed. A directory over
60 `@regression` files is refused with its subdirectories listed; pick from those.
`bun test:e2e:domain <dir> -- --list` previews without running.

Never wait on a held lock with a loop of your own: `--wait`, or the background task's completion, is
the only waiting primitive.

Read the step list off the run itself; the ones an audit leans on (Smart E2E is solo only: in lane
mode the router runs it):

- **Format** (`bun fmt --check .`) and **ESLint** (`--max-warnings 0`): layer boundaries, functional
  rules, size limits, the Effect invariants.
- **Global Drift Check**: `Layout Drift`, `Boundary Pattern Liveness`, `Path Reference Drift`,
  `Generated Assets Drift`, `Doc File Presence` and the rest; each has its own `--skip-<name>`.
- **TypeScript**: `bun check`, TypeScript 7 semantics.
- **Effect Diagnostics** (`@effect/tsgo`, severities in `tsconfig.tsgo.json`): runs by default and
  fails on ANY diagnostic, error, warning or message, read off its summary line rather than its exit
  code. The only sanctioned exception is a per-line `// @effect-diagnostics-next-line <rule>:off` with
  a stated reason; verify one by deleting it and seeing the diagnostic return. Alone:
  `bun run typecheck:effect`.
- **Declaration Emit**: TS7056, TS4023, TS4058, which a plain typecheck misses.
- **Unit Tests**, **Knip**, **Test File Presence** (every `src/domain` source file has a co-located
  `*.test.ts`; presence, not coverage).
- **Smart E2E**: the `@regression` specs related to the changed files, capped; it never stands in for
  the domain sweeps.

`gates:lane` runs every step even after a red one, so one pass names every red. `bun run quality`
stops at the first red step, so the steps after it have not run yet: fix, check that red alone, then
run quality to its end and count the step lines against the total before calling it green.

No `--skip-*` flag in an audit: the pass runs once, so it runs whole. A quick check while iterating is
a guard of §3, never a trimmed quality run.

## 5. A red, and rollback

1. **Whose is it?** Re-run that one check at the merge base: in a control worktree, by the recipe of
   the `diagnosing-e2e-failures` skill (step 4, "A control worktree on the base commit"), with
   `git merge-base HEAD <base>` as the commit. Red there too: inherited. Report it with the command
   and the sha, do not fix it, and do not refactor the code it holds.
2. **Load, not a finding**: a drift check reported UNKNOWN, a unit timeout. Note it and re-run it
   alone once, at the end. Green alone, say it was load; still UNKNOWN, report UNKNOWN.
3. **Yours**: fix or roll back at once. Never leave the tree broken.
4. **Two attempts at most per refactoring.** After the second failure: roll back every change of that
   refactoring (by path, in your own worktree; never `git stash`, never a tree-wide reset), record
   "Refactoring of `<file>` caused `<failure>`. Rolled back; manual review required.", move it to the
   Phase 1.2 recommendations, and carry on with the next item.
5. Confirm the fix or the rollback with the check that was red, and the guards of the files it
   touched. Never a second whole `gates:lane`: the router's quality run is the backstop.
