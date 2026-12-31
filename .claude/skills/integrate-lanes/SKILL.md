---
name: integrate-lanes
description: Use when a router has parallel lanes to merge back at the end of a programme — integration worktree, one merge at a time with the per-merge gates, generated payloads regenerated, ONE quality run, the domain sweeps, routing reds, then the fast-forward of main and worktree cleanup. Drives `bun run integrate:lanes`. Not for writing a lane's brief (use briefing-a-lane).
argument-hint: '<slug> <lane-branch>...'
---

# Integrate lanes

The router's end-of-programme procedure. The binding lines are in `.claude/rules/parallel-gates.md`;
this is how to carry them out. The router merges, gates and routes; **it fixes nothing itself**.
**Merge once**: `main` moves once, at step 10, after every lane of the programme is merged and
gated. A wave or round closes on the integration branch, never on `main`. **Several waves**: keep
one integration branch for the whole programme, merge each wave into it with steps 1 to 4, cut
the next wave's lanes from it (`--base chore/integrate-<slug>`), and run steps 5 to 11 once, after
the last wave (a quality run on the integration branch between waves is allowed: it moves nothing).
Long recipe with every command: [`references/recipe.md`](references/recipe.md). Traps already
paid for, with their fix: [`references/traps.md`](references/traps.md) — read it once per programme.

## Live context

!`git worktree list 2>/dev/null || true`

## The procedure

1. **Wait for every hand-back.** Each lane's report, each with its `TOUCHED DOMAINS:` line. Never
   message a lane that is waiting on its own delegate (it resumes and hands back incomplete). A
   lane with uncommitted work is not done: ask it, or wip-commit it, never discard it.
2. **Check each lane before merging it.** Its report must show its one `bun run gates:lane` pass,
   with every red explained: fixed and that step re-run green, load, or UNKNOWN re-run alone. That is
   enough; never ask for a second whole pass. Re-run in the lane's worktree only what is missing
   (the whole `bun run gates:lane --base <lane's base>` when no pass was run). A lane cut from
   an integration branch inherits peer commits: `git merge-base main <branch>` tells you whose.
3. **Create the integration worktree:** `bun run integrate:lanes new <slug>` (cut from local
   `main`, frozen install). Work there with explicit paths.
4. **Merge one lane at a time:** `bun run integrate:lanes merge <branch>` (dry run: commands,
   predicted conflicts), then `... merge <branch> --apply --wait`: it queues oldest-first for the
   machine lock (never retry by hand) and holds it for the per-merge cheap gates, the whole
   `scripts/quality/check-drift.ts` included. A red belongs to the merge just made.
   - **UNKNOWN is not green.** A drift check cut off under load verified nothing, whatever the exit
     code: re-run it alone (`bun run scripts/drift/<check>.ts`) before the next merge.
   - **Generated payloads are regenerated, never hand-merged**; the tool does it and commits one
     `chore(assets):` commit. Two lanes each adding a `## DEC-…` entry to `decisions.md` are unioned,
     newest first; a `FEATURES.md` conflict only in its counters or table padding is merged on its
     text and regenerated. A conflict in a hand-written file stops the tool: resolve it hunk by hunk, never
     with a whole-file `--theirs`, conclude with `git add <file> && git merge --continue` (or
     `git commit --no-edit`), then `bun run integrate:lanes gates --wait`: a re-run of `merge` says
     "already merged" and gates nothing. Detail: `references/recipe.md` §3.
5. **Finish every merge, then start the heavy gates.** A merge holds the machine lock, so it can
   never overlap a heavy gate; an idle peer session is not a released lock (`references/traps.md`).
   Then run `bun run integrate:lanes reconcile` once: it rewrites the stories' Status column AND
   regenerates the manual payloads that embed their criteria, checks the generated assets, and
   commits one `chore(progress):` commit. Never `progress --update-stories` alone: the docs payload
   goes stale and quality turns red at Drift Checks. A lane never reconciles (a stale base rewrites
   every story the backlog reaches).
6. **One `bun run quality --wait`**, wrapped in `caffeinate -i` on macOS. Quality stops at the
   first red step: after each fix, re-run it to the end. Its last line is the verdict, read with
   `tail -1`: `QUALITY: green <ran>/<planned>` or `QUALITY: red at <step>, <n> not run`.
7. **Domain sweeps:** one `bun test:e2e:domain <dir> --wait` per directory in the union of the lanes'
   `TOUCHED DOMAINS:`, deduplicated, parents covering children; all `none` → none. A lane that
   changed shared render or CSS code adds the `pages/*` subdirectories drawing through it.
8. **Perf:** `bun run perf:check --counts --wait` when any lane touched a read, an island, a write or
   navigation.
9. **Route each red to its lane** as a fix-up commit on the lane's branch (the lane re-runs only
   that red, never a new `gates:lane` pass), merge the fix-up with step 4, and re-run from there.
   Across sessions, sweeps and perf go through `--wait`; the session closest to finishing goes first.
10. **Fast-forward `main`, once, announced.** Only when every lane of the programme is merged and
    steps 5 to 9 are green; work still open waits for this landing, it never gets one of its own.
    Announce the move to the peer sessions; wait for a go only from a session working in the
    primary checkout (a worktree's gates measure from its merge base, which the move leaves alone).
    In the primary checkout: no `.git/MERGE_HEAD`, no untracked copy of a file the branch adds, then
    `git merge --ff-only chore/integrate-<slug>`. Refused because `main` moved: run
    `bun run integrate:lanes merge main --apply --wait` once, and re-run step 6 only when that
    merge conflicted, or brought a change to a file the programme touched or to `package.json`,
    `bun.lock`, `bunfig.toml` or a `tsconfig*.json`; otherwise fast-forward. After a dependency
    change, `bun install --frozen-lockfile` in the primary checkout.
11. **Clean up after the final hand-back only.** `bun run worktree remove <slug>` for every lane and
    for `integrate-<slug>`, from the primary checkout: it refuses uncommitted work and an unmerged
    branch, moves gitignored `captures/` into the primary checkout first (removal deletes it), then
    runs `git worktree remove` and `git worktree prune`. Without the script: move `captures/` by hand,
    then `git worktree remove ../sovrium-<slug>` and `git worktree prune`.

## Report

The merge order with each merge's gate verdict; the quality run's `QUALITY:` line; each sweep
and perf run; every red with the lane it went to; the final `main` SHA; the worktrees removed.
