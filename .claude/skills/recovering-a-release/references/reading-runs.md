# Reading release runs, jobs and logs

Everything here is read-only and open to anyone. Finding a run and reading a red job's log is `reading-ci-logs`; this page
says what the two runs of a release are made of. Quote every URL that carries a `?`: zsh globs it otherwise.

**Contents:** The `ci.yml` run of a `release:` push · The `release.yml` run of a tag · Waiting for a run

## The `ci.yml` run of a `release:` push

```bash
gh run list --repo sovrium/sovrium --workflow ci.yml --commit "$(git rev-parse origin/main)"
```

It is an ordinary run of every test, plus three jobs. Re-read `.github/workflows/ci.yml` when a name here does not match.

- **`Release Gates`** starts at once, beside the tests: who pushed, the code-scanning alerts, the commit analysis. Its summary
  shows the version and the changelog section, and the verdict line `Code-scanning verdict: …`.
- **`Cut the Release`** starts after a green `CI Result` and `Release Gates`, and waits for the maintainer's approval of
  `release-cut`. In order: `main` has not moved, the spec progress, the files a release writes, the commit, the tag, one
  atomic push. A red step before the push leaves nothing behind.
- **`Tell the closed issues`** comments on the GitHub issues the release closes. It never turns red.

The release commit starts one more CI run on `main`. It cuts nothing: its message does not start with `release:`.

## The `release.yml` run of a tag

```bash
gh run list --repo sovrium/sovrium --workflow release.yml --limit 3
gh run view <id> --repo sovrium/sovrium                       # job states, waiting approvals
gh run view <id> --repo sovrium/sovrium --log-failed          # every failed step's log
gh run view <id> --repo sovrium/sovrium --json jobs --jq '.jobs[] | "\(.databaseId) \(.name) \(.conclusion)"'
gh api repos/sovrium/sovrium/actions/jobs/<job_id>/logs       # one job's whole log
```

The jobs, read off the workflow: `release` (creates the draft), `submit-dependency-snapshot`,
`build-binary-{macos,linux,windows}`, `build-desktop`, `assemble-updater-manifest`,
`aggregate-checksums`, `sign-release`, `smoke-windows-install`, `publish-release` (un-drafts),
`update-homebrew`, `update-scoop`, `verify-install-scripts`, `verify-updater-manifest`,
`build-docker`, `tag-docker-latest`.
Re-read `.github/workflows/release.yml` when a name here does not match. The jobs that run in the
`release` environment (`build-desktop`, `sign-release`, `publish-release`, `update-homebrew`,
`update-scoop`) pause for maintainer approval.

What blocks what: `publish-release` is SKIPPED unless the three CLI lanes, `sign-release` and
`smoke-windows-install` succeeded, and FAILS on a desktop lane that did not (its error names the way
out) or on a `MISSING:` asset. After a red desktop lane `sign-release` still signs what the others
built and `latest.json` names only those platforms (`LEFT OUT:` in the log). The taps,
`tag-docker-latest` and the two `verify-*` jobs need `publish-release`; `build-docker` needs only
`release`.

## Waiting for a run

A release lasts most of an hour. `gh run watch <id> --repo sovrium/sovrium --exit-status` as a background task, never a loop
that sleeps (`reading-ci-logs` → "Waiting for a run"). Then read the run's own state, not the notification's exit code.
