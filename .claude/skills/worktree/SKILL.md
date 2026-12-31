---
name: worktree
description: Use when about to write files and you need your own git worktree (standing rule R2), when a file you must edit is dirty in the primary checkout, before committing in a worktree, or when cleaning up a merged or abandoned one. Drives `bun run worktree` (new, adopt, predict-clobber, remove, list) and says when each applies. Not for merging lanes back (use integrate-lanes).
argument-hint: '[new <type>/<slug> | adopt <file>... | predict-clobber | remove <slug> | list]'
---

# Worktree

The binding lines are in the root `CLAUDE.md` (R2) and `AGENTS.md` (Concurrent Agent Safety); the
mechanics are `bun run worktree` (`scripts/dev/worktree.ts`, `--help` for every flag). This skill is the
judgement around them. Detail and history: `docs/architecture/claude-md/agent-routing-and-worktrees.md`.

## Live context

!`git worktree list 2>/dev/null || true`

The first path above is the primary checkout. Write paths out in full; never guess one.

## 1. Do you need one, and which?

- **R2 triggers on the first write**, a plan file included. Reading, searching and answering need none.
- **Spawned by the harness into `.claude/worktrees/agent-<id>`?** That IS your worktree: confirm with
  `git rev-parse --show-toplevel` and use it. Never create a second, never remove it, never rename
  its branch (the creator merges it by that name).
- **Handed a path in a brief?** Use that one, with explicit paths in every command. Your cwd stays
  the primary checkout, so the guards protect you only from your first `Write`/`Edit` into the
  worktree, or first command starting `cd <worktree>` or `git -C <worktree>`: that call anchors
  you there. A first write that is itself misrouted is not caught, so touch the worktree first.
- **Otherwise create it:** `bun run worktree new <type>/<slug>` from the primary checkout. `<type>`
  is a conventional-commit type (non-bumping unless the change is a user-facing capability or a
  bug fix wanted in the changelog) or `design/`. `--base <branch>` only on purpose: a
  worktree cut from an integration branch carries peer commits that are not yours. The tool also
  writes `.env.local` with helper ports no other registered worktree uses.
- **The script is absent on your base** (an old branch): the literal steps are
  `git worktree add ../sovrium-<slug> -b <type>/<slug> main`, `bun install --frozen-lockfile` inside
  it, and a gitignored `.env.local` with `AI_TEST_PORT`, `WEBHOOK_TEST_PORT` and
  `MOCK_SERVER_PORT` set to ports no peer's `.env.local` uses.
- **Working in a tool that can create worktrees itself?** Create the worktree here as above and
  open it there: its own command skips the naming, the ports and what `remove` relies on.

After the first two or three edits, `git status` in the worktree: clean means your writes went to
the primary checkout through an absolute path. Stop and move them.

## 2. Before editing a file someone else may be holding

A worktree starts from a commit, not from the primary checkout's working tree. If the file is dirty
or untracked there (`git -C <primary> status --short -- <file>`), it is a peer's uncommitted work:

- It is yours to build on (the brief says so, or the maintainer did): `bun run worktree adopt <file>...`
  copies it in and prints the list. **Put that list in your final report**, so the merge is
  reconciled. `--force` only when you mean to overwrite your own edits to it.
- It is a peer's in-progress work on another task: do not adopt it, and do not edit the file
  without asking the router. Two writers on one file is a merge conflict at best.

## 3. Before every commit

`bun run worktree predict-clobber` (from inside the worktree; `--base <branch>` if your base is not
`main` or an open integration branch). For each file you touched it lists the lines the primary
checkout holds that you do not:

- **`PEER` lines** (uncommitted in the primary checkout, not in your branch, not in the shared
  ancestor): a peer is writing them now. Merging your branch would drop them **without a
  conflict**. Re-apply them in your worktree, then run it again. Exit 1 until none are left.
- **Lines "main committed since your base"**: counted on the last line, never listed. Work that
  landed on `main` after you started; the three-way merge keeps it: nothing to re-apply, and no
  reason to merge `main` in (merge-once, `.claude/rules/parallel-gates.md`).
- **Lines "your branch or its base replaced"**: deletions on your side of the history, yours or your
  base's. Expected; glance at the count.
- A moved line reads as present, so the check proves no loss, not that the merge is clean.

**Commit by path when another agent shares the worktree.** The index is shared too, so a bare
`git commit` also takes what a peer staged. Use `git commit -F <file> -- <your paths>`, after a
`git add` of any new file (an untracked path is refused otherwise). This form takes each file whole,
as it stands on disk, not the hunks you staged: check with `git show --stat`.

`git diff --stat` cannot see any of this: against a HEAD that never carried a peer's line, its
absence looks like nothing.

## 4. Finishing and removing

- Commit everything (uncommitted work is lost on removal). What follows depends on the clone's
  role, which `bun run doctor` prints:
  - **Maintainer**: leave the branch for a **local** merge: never push, never a PR, never a
    release. It reaches `main` once, when the task or the programme it belongs to is done; a move
    of `main` meanwhile is not a reason to merge it in.
  - **Contributor**: the person types `/open-pr`, which pushes the branch to their own fork and
    opens the pull request once they confirm. Never push any other way, and never to the canonical
    repository, a tag or a release commit: a hook denies those three. The worktree is removed
    after the pull request is merged or closed.
- **Removal is the creator's**, after the merge (or an explicit abandonment) and after the final
  hand-back of anyone using the worktree. A delegated lane never removes its own worktree.
- `bun run worktree remove <slug>` from outside it. It refuses uncommitted work always, an unmerged
  branch unless `--abandon` (only when the maintainer or router abandoned the work), moves
  gitignored `captures/` into the primary checkout first (removal deletes ignored files), then runs
  `git worktree remove` and `git worktree prune`. `--into <branch>` when the merge target is not
  `main`. It never touches a worktree you did not name.
- `bun run worktree list` shows every registered worktree, merged or not, dirty or not: use it to
  find your own leftovers, never to clean up someone else's. Leaving yours behind is a defect.

## Report

Name the worktree path and branch, the files you adopted (or "none"), the `predict-clobber`
verdict before your last commit, and whether the worktree was removed or is left for the router.
