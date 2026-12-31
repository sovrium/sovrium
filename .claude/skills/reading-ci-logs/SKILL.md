---
name: reading-ci-logs
description: Use when a CI run is red, stuck or unknown and you need to know why - a `ci.yml` run of a pull request or of `main`, a red E2E shard or a required check. Finds the run by commit sha, lists its jobs, reads the failing logs and returns the excerpt and a verdict - code, flake or host fault. Read-only. For a release cut that went wrong, use recovering-a-release.
argument-hint: '<full commit sha | run id | pull request number>'
context: fork
agent: general-purpose
---

# Reading CI logs

Read-only, and every agent's own: nobody hands a CI read to someone else, and **nobody SSHes to a
host** to read a log or a database. The argument is `$ARGUMENTS`.

## Before you start

- **Quote every URL that carries a `?`**: zsh globs it and the command fails before it runs.
- **A sha, not a branch name.** Resolve `git rev-parse <ref>` in the worktree that holds the
  commit; a lane's sha is not the primary checkout's `HEAD`.
- **Release cut** (a `release:` push, `release.yml`): stop and
  use `recovering-a-release`; its `references/reading-runs.md` knows that run's job graph.

## GitHub (`sovrium/sovrium`)

```bash
gh run list --repo sovrium/sovrium --commit <full sha>            # every workflow's run on that commit
gh pr checks <number> --repo sovrium/sovrium                       # the same, from a pull request
gh run view <id> --repo sovrium/sovrium                           # its jobs
gh run view <id> --repo sovrium/sovrium --log-failed              # every failed step's log
gh api repos/sovrium/sovrium/actions/jobs/<job_id>/logs           # one job's whole log
```

- **A pull request's run tests the merge** of the branch into `main`, not the branch alone: reproduce on that.
- **`CI Result` red** only repeats another job's red, or a required job that was skipped: read its summary, then that job.
- **A red E2E shard** ends its log with the list of failed and flaky tests, and uploads its traces as an artifact. Reproduce
  with `bun test:e2e -- <file> --grep <ID>` on the same tree.
- **Exit 137, or "the runner has received a shutdown signal"**: out of memory
  (`docs/infrastructure/cicd/workflows.md`, "Reading an out-of-memory failure").
- **A run that never starts** on a first contribution waits for a maintainer's approval.

The jobs and what each proves: `docs/infrastructure/cicd/workflows.md`; re-read `.github/workflows/ci.yml` when a name here does
not match.

## Waiting for a run

Never a foreground `sleep`, never a `pgrep` loop, never an unbounded `until`/`while … sleep` (a
hook denies it: if the state it waits for never comes, it runs for days). Run
`gh run watch <id> --repo sovrium/sovrium --exit-status` as a background task.
Then read the job's own lines: a notification's exit code is not evidence.

## Verdict

Classify each red job as exactly one of:

- **code**: an assertion, a type error, a lint or gate failure that reproduces locally. Route it
  to the owner of the surface (`CLAUDE.md` R1); a gate's red points at its contract in
  `docs/architecture/quality-gates.md`.
- **flake**: green on retry or locally on the same tree, red only under load. Say which, with
  both results.
- **host fault**: a lost machine, a failed download or a 5xx from GitHub. Re-run the failed jobs, or report the run id,
  the job and the excerpt to the maintainer, who may.

## Report

The run (its id and URL), the sha, every job with its state, and for each red job: the excerpt (at most 30 lines), the verdict and the next owner. 
