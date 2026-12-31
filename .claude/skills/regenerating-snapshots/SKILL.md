---
name: regenerating-snapshots
description: Use when the maintainer asks to mint, regenerate or accept E2E snapshot baselines (pixel or ARIA) - a new baselines spec, a diff to accept after a deliberate UI change, or `Snapshot Baselines Present` red. Dispatches the Linux regenerator on a pushed branch, reads its run, and reviews the baselines it commits before anyone accepts them. User-invocable only.
argument-hint: '<pushed branch> [<spec path or glob>]'
disable-model-invocation: true
---

# Regenerating snapshot baselines

What binds is `.claude/rules/e2e-snapshots.md`: baselines come only from the Linux regenerator,
never from macOS, and are never hand-edited. The machinery (the gate, the path template, who
asserts a baseline) is `docs/architecture/testing-strategy/19-per-platform-snapshots.md`.

## 1. Before dispatching

- **The branch must already be on GitHub.** The regenerator runs on the branch it is
  started from (`--ref`), never `main` or a tag, and pushes its commit back to it. Pushing is an
  outward action: it needs the maintainer's go or the release-manager's standing one.
- **Know what should move.** List the baselines-bearing specs the change reaches (the five
  surfaces are in the rule; `scripts/drift/check-snapshot-baselines-present.ts` names every
  registered `BaselineSet`). A new baselines spec registers its set there first, or nothing
  checks that its files exist.
- **Nothing local.** Never run `UPDATE_SNAPSHOTS=true` or a `test:e2e:update-snapshots*` script
  here: `scripts/dev/e2e-run.ts` refuses it off Linux, and a darwin file is dropped by
  `.gitignore`.

## 2. Dispatch and read the run

`gh workflow run update-snapshots.yml --repo sovrium/sovrium --ref <branch> -f spec='<path or glob>'` (blank: every
baseline-bearing spec, discovered, run serially; up to an hour). Dispatches on one branch queue
behind each other, and each works on the commit it was started on: once a run has pushed, or the
branch has moved, a run started before that is refused at its push. Start it again. Read the run
with the `reading-ci-logs` skill.

- **Red run**: it committed nothing, by design (never a partial set), and uploaded
  `test-results/` as an artifact (`gh run download <id> --repo sovrium/sovrium`). Diagnose from the
  log and the artifact; a test that fails before its capture is a product or spec red, routed to
  its owner, not a snapshot problem.
- **Green run**: it pushed one commit to the branch. Fetch it into the worktree. A commit pushed by a workflow starts no
  CI: start `ci.yml` by hand on the branch (go), or push the next commit yourself.

## 3. Review before accepting

`git -C <worktree> show --stat <commit>` then, per file:

- **`.aria.yml`**: read the diff. Every changed role, name or level must be explained by the
  change being made; an unexplained one is a regression, not a new baseline.
- **PNG**: Read the new image (and the old one from `<commit>^` when it changed). Look for what
  should not be there: a clock, a boot time or a release string (the capture region is wrong),
  a half-mounted island or a fallback font (the spec did not `settleForSnapshot`), anything the
  change did not touch.
- **Counts**: `bun run scripts/drift/check-snapshot-baselines-present.ts` passes on the branch.

Accepting is the maintainer's or the release-manager's call, on this review. Rejecting means fixing
the spec or the product and dispatching again; the commit is reverted, never edited.

## Report

The dispatch (branch, spec input, run id), the run's verdict, the commit it pushed, every changed
baseline with its explanation, anything unexplained, and the present-check result.
