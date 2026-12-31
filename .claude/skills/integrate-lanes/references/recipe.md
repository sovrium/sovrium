# The integration recipe, step by step

The long form of the `integrate-lanes` skill. Each step names the command and what to read in its
output. The tool is `scripts/dev/integrate-lanes.ts` (`bun run integrate:lanes --help`); the
rationale behind the shape is `docs/architecture/parallel-gates.md`.

## 1. Integration worktree

```bash
bun run integrate:lanes new <slug>            # ../sovrium-integrate-<slug> on chore/integrate-<slug>, from local main
bun run integrate:lanes new <slug> --dry-run  # print the commands only
```

It runs a real `bun install --frozen-lockfile` inside the new worktree, never a symlinked
`node_modules` (a symlinked tree renames every island chunk and the generated-assets check fails).

Why a branch and not `main`: a peer merging into shared `main` while a quality run reads the tree
produces false reds (an `ENOENT` on a moved file, a "generator failed" on half-regenerated assets)
that belong to no lane. On a branch nobody else merges into, a red is a real finding.

## 2. One merge at a time

```bash
bun run integrate:lanes status                 # branch, lanes merged so far, merge in progress, lock
bun run integrate:lanes merge <lane-branch>    # dry run: git commands, predicted conflicts, how each resolves
bun run integrate:lanes merge <lane-branch> --apply --wait   # queues for the machine lock
```

`--apply` refuses, before touching anything, on a branch that is not `chore/integrate-*`, a merge
already in progress or uncommitted tracked changes. It then TAKES the machine lock for the merge
and its gates: without `--wait` it refuses when a heavy gate holds the lock or `--wait` runs are
queued; with `--wait` it queues oldest-first with the heavy gates, prints the holder once, and
re-runs the checks above once it has the lock. It then runs `git merge --no-ff` and the per-merge
cheap gates:

| Gate | Scope |
|---|---|
| Format, ESLint | the files the merge brought; ESLint skipped on an empty list (eslint with no paths lints the whole repository and runs out of heap) |
| TypeScript | `bun run typecheck` |
| Drift | the WHOLE `scripts/quality/check-drift.ts`; a check cut off at its deadline is reported UNKNOWN |
| Commits | `bun run scripts/release/analyze-commits.ts --dry-run` |

A red belongs to the merge just made. An UNKNOWN check is re-run alone
(`bun run scripts/drift/<check>.ts`) before the next merge, and its result is what counts.

The repository is a partial clone (`blob:none`): a `Could not read <sha>` during a history walk is
a blob not fetched yet. Re-run the command before concluding anything from it.

## 3. Generated payloads: regenerate, never hand-merge

Lanes commit their regenerated payloads (the `*.generated.ts` files, most in
`src/infrastructure/assets/`, plus `schemas/app.json` with its split companions
`schemas/app.index.json` and `schemas/app/*.json`, `SPEC-PROGRESS.md` and its siblings), so two
lanes that touched one generator's input conflict on its output. `merge --apply` handles it:

1. For each conflicted file that is GENERATED, and only those, it takes the lane's side
   (`git checkout --theirs -- <file>`, one file per argument), concludes the merge, runs the file's
   regeneration command and commits the result as one `chore(assets): regenerate … after merging <lane>`.
2. A conflict in a declared append-only log (`APPEND_ONLY_LOGS` in
   `scripts/dev/integrate-lanes-logs.ts`: `docs/user-stories/decisions.md` only) is resolved as
   the union of the two sides' new entries, newest id first, when each side only ADDS whole
   entries at the top. It stops instead, naming the reason, when the text above the entries
   changed, an existing entry was removed, moved or edited differently on both sides, a new entry
   sits below an old one or under an id not above the base's highest, or both sides took the same
   id with different text (allocate a new one with `bun run ids:next`). The dry run predicts which.
3. A conflict in a hand-written file with generated columns (`GENERATED_COLUMN_FILES` in
   `scripts/dev/integrate-lanes-tables.ts`: `docs/user-stories/FEATURES.md`, whose Priority and
   Progress cells `bun run progress` rewrites) is merged on its hand-written text: each version's
   table padding is dropped and its generated cells masked, the three are merged with
   `git merge-file`, and when that is clean the cells are filled back and the file formatted; the
   tool then runs `bun run progress --no-error` and commits the regenerated numbers with the other
   payloads. Any hand-written hunk changed on both sides (two rows inserted at the same place
   included) stops it like step 4, naming the count. The dry run predicts which.
4. A conflict in a hand-written file stops the tool with the merge in progress and the file named.
   Resolve it hunk by hunk in an editor. A whole-file `--theirs` drops the lines git had merged
   cleanly from the other side, silently. Conclude with `git add <file> && git merge --continue`
   (or `git commit --no-edit`: the commit-classification guard lets a commit whose subject is the
   merge's own `Merge …` through while `MERGE_HEAD` exists, since the changelog skips it), then run
   `bun run integrate:lanes gates --wait`: the per-merge gates of the last merge, which a re-run of
   `merge` would skip as "already merged".

By hand, when the tool is not usable: take a side for generated files only, conclude, run the whole
`scripts/quality/check-drift.ts`; every stale payload fails its own row and the row names its fix command
(Generated Assets Drift prints `fixCommand`; Schema Drift prints
`bun run src/cli/index.ts schema --output schemas/app.json`, which rewrites the split files too;
`SPEC-PROGRESS.md`, `README.md`,
`SPEC-WARNINGS.md` come from `bun run progress`). Commit, re-run `check-drift.ts` until clean. In
zsh, never pass a list as an unquoted `$LIST` (it is ONE argument there); loop:

```bash
git diff --name-only --diff-filter=U | while read -r f; do git checkout --theirs -- "$f"; done
```

### Reconcile the stories, after the last merge

```bash
bun run integrate:lanes reconcile --dry-run    # the commands, nothing changed
bun run integrate:lanes reconcile              # one chore(progress): commit
```

It runs the release job's own regeneration (`REGENERATE` in
`scripts/progress/ci-progress-commit.ts`): `progress --no-error --update-stories`, then `build:docs`
(the manual payload `embedded-docs-behaviour.generated.ts` embeds the stories' criteria), then
`build:css-assets`, then asserts Generated Assets Drift on the staged tree, and commits. It refuses
off a `chore/integrate-*` branch, during a merge and on uncommitted tracked changes. By hand, the
same three commands in that order, never the first alone: that left the docs payload stale and cost
a full quality run, red at Drift Checks, in two programmes.

## 4. The heavy gates, once, after the last merge

```bash
caffeinate -i bun run quality --wait
```

Read the step count in the output against the number of steps quality runs: it stops at the first
red step, and the steps after it never ran. After each fix, run it again to the end.

## 5. Domain sweeps and perf

```bash
bun test:e2e:domain <dir> --wait               # once per directory in the union of TOUCHED DOMAINS
bun test:e2e:domain --suggest --base main      # what the integration diff maps to, as a cross-check
bun run perf:check --counts --wait             # only when a lane touched a read, island, write or navigation
```

Deduplicate; a parent you run covers its children. A directory over 60 `@regression` files is
refused with its subdirectories listed: pick from those. When a lane changed shared render or CSS
code (`src/presentation/render/**`, `src/infrastructure/css/**`, a per-page stylesheet), add the
`pages/*` subdirectories whose specs draw through it: Smart E2E inside quality keeps only the most
related specs and cannot stand in for them. A perf counts regression is routed like any red; the
timed report is read, never gated. Lowering the perf baseline after a wave that improved a count is
the toolchain owner's commit, on the integration branch.

## 6. Reds go back to their lane

Each red becomes a fix-up commit on the lane's own branch, written by the lane's owner. Merge the
fix-up with step 2 and re-run from there. The router edits nothing.

## 7. Fast-forward `main`, once

The programme's only move of `main` (merge-once, `.claude/rules/parallel-gates.md`): every lane
merged, steps 3 to 6 green. Work still open waits for this landing; it never gets one of its own.

1. Announce to the peer sessions that `main` is about to move. Wait for a go only from a session
   working in the primary checkout: a worktree's gates measure from its merge base, which the move
   does not change.
2. In the primary checkout: `test -f .git/MERGE_HEAD` must be false (a peer's merge in progress),
   and no untracked file may sit where the branch adds one (it blocks the merge; move it aside).
3. `git merge --ff-only chore/integrate-<slug>`. Refused: `main` moved. Run
   `bun run integrate:lanes merge main --apply --wait` once (payloads regenerated, per-merge gates
   run). Re-run step 4's quality only when that merge conflicted, or brought a change to a file the
   programme touched (`git diff --name-only <old main>..main` against the programme's files) or to
   `package.json`, `bun.lock`, `bunfig.toml` or a `tsconfig*.json`: otherwise both sides were gated
   and the per-merge typecheck and drift run checked their union. Then try again.
4. After a dependency change, `bun install --frozen-lockfile` in the primary checkout: its
   `node_modules` is stale otherwise.

## 8. Cleanup

After the final hand-back only (a lane still reporting may need its worktree). Move any gitignored
`captures/` into the primary checkout first: `git worktree remove` deletes ignored files with the
tree. Then `git worktree remove ../sovrium-<slug>` per lane and for the integration worktree, and
`git worktree prune`. Never remove a worktree holding uncommitted work.

`bun run worktree remove <slug>` (run from the primary checkout) does all of it and refuses what
must be refused: uncommitted work always, a branch not merged into `main` unless `--abandon`
(`--into <branch>` for another target). `bun run worktree list` shows which worktrees are merged
and clean, so which are ready to go.
