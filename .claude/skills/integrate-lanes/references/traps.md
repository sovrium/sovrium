# Traps already paid for

Each line: the symptom, then what to do. They were collected from past programmes; the binding
ones also stand in `.claude/rules/parallel-gates.md`.

| Symptom | Do |
|---|---|
| A drift check "did not finish within … and was cut off" while the gate looks green | UNKNOWN is not green. Re-run that check alone (`bun run scripts/drift/<check>.ts`), when the load has dropped if it times out again. |
| The same drift check is cut off in every whole run but passes alone | It outgrew its deadline (`Config Compatibility`, 2026-12-08). Route a raise of its `CHECK_TIMEOUT_OVERRIDES` row (`scripts/lib/drift/deadlines.ts`) to `repo-toolchain-architect`, with the measurement. |
| A unit test red only on a timeout, still red when re-run alone under the same load | Re-run when the load drops before calling it a finding. Red on an idle machine is a finding. |
| A lane's diff against `main` shows work it never did | It was cut from an integration branch and inherited peer commits. `git merge-base main <branch>`; measure against its real base. |
| A lane wrote into a sibling's worktree | Its brief lacked the literal `git worktree add` line and explicit paths. Brief with the `briefing-a-lane` skill. |
| A lane handed back early and incomplete, or a delegate's uncommitted work vanished | Never message a lane waiting on its delegate (any message resumes it); never discard a delegate's work before its report: ask it, or wip-commit. |
| Quality reported red and the router fixed that one step, then shipped | Quality stops at the first red step; later steps never ran. Re-run to the end and count the step lines. |
| False reds (`ENOENT`, a generator that "failed") during quality | Someone merged into the branch while the gate ran. Finish every merge first; `merge --apply` takes the lock, so it cannot overlap a heavy gate. |
| `merge --apply` refused: the lock is held by a session that looks idle or "paused" | An idle peer session is not a released lock: a backgrounded gate outlives its session's turn and keeps running. `merge <branch> --apply --wait` queues oldest-first; never retry by hand. |
| A peer's acceptance run broke when `main` moved | Only a session working in the primary checkout can see the move: announce it, wait for that session's go, check `MERGE_HEAD`. A worktree's gates measure from its merge base. |
| `main` merged into the integration branch at every move, quality re-run each time | Merge once: `main` comes in on a need, or once when the final fast-forward is refused, and quality re-runs only on a conflict or an overlap (recipe §7). |
| A lane re-applied lines from `main` before each commit because `predict-clobber` called them `PEER` | Fixed 2026-12-19: a line `main` committed is counted as kept by the merge, not flagged. A `PEER` line is now only a peer's UNCOMMITTED line in the primary checkout. |
| `git checkout --theirs $LIST` resolved nothing, or a hand-written file lost lines | zsh does not word-split an unquoted `$LIST` (loop with `while read -r`); a whole-file `--theirs` drops cleanly merged lines, so only generated files take a side. |
| No conflict marker left, yet `git commit` refuses the merge | An unmerged file can hold no marker (deleted on one side, modified on the other). Ask the index, not the text: `git diff --name-only --diff-filter=U`. |
| The typecheck is green after a merge touched a generated file | It proves nothing there: generated files carry `@ts-nocheck`. Regenerate them and run `Generated Assets Drift`. |
| A Markdown table conflicts whole: both sides re-padded it | Compare with padding ignored (`git diff -w <file>`), keep both sides' rows, and check the ancestor (`git show :1:<file>`) before keeping an edit. |
| `Spec Id Uniqueness` red at a merge, each lane green alone | Two unmerged branches took the same id. Renumber the LATER test on its own lane branch with `bun run ids:next`, then merge again. |
| `--suggest` after a core-contract change lists nearly every domain | Sweep the union of the lanes' `TOUCHED DOMAINS:`; split a refused parent into the subdirectories the change reaches. |
| `git merge` refuses: "untracked working tree files would be overwritten" | An untracked copy sits in the primary checkout. Move it aside, merge, then compare. |
| Errors about missing modules in the primary checkout after the merge | A deps merge left its `node_modules` stale: `bun install --frozen-lockfile`. |
| A long gate died with no failure printed | The laptop slept. Wrap it: `caffeinate -i bun run quality --wait`. |
| Captures gone after cleanup | `git worktree remove` deletes gitignored files. Move `captures/` out first. |
| Two sessions' sweeps slow each other to timeouts, or a lane's wait loop (`pgrep`, `until grep … sleep` on a log or output file) never returns and its finished lane shows "waiting on a shell" | Every sweep and perf run takes `--wait` (the session closest to finishing goes first); a `pgrep` loop matches its own shell, and a loop on a file waits forever for a line a run that ended another way never writes. Stop that shell by its task id; the hook `enforce-no-wait-loop.ts` denies new ones. |
| `Could not read <sha>` during `git log -p` or a drift check | Partial clone, blob not fetched yet. Re-run. |
