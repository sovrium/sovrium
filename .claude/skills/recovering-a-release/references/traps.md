# Recovery traps

Failure modes a past release paid for, each with its fix. It binds nothing on its own: the
binding lines are in `.claude/agents/release-manager.md`. Version numbers say where a trap bit;
re-check a trap against the current workflows and scripts before acting on it.

## Reading the run

| Symptom | Cause | Fix |
|---|---|---|
| A notification says exit 0 but the run is red | Background notifications have reported exit 0 over real failures | Read the run itself (`gh run view <id>`) and the job's own lines |

## Classifying a red

| Symptom | Cause | Fix |
|---|---|---|
| A test red on CI, green locally, red identically on every retry (0.43.0, a p95 rounding) | Deterministic environment difference (Linux, the CI database image), not a flake | Treat as real; route with the CI evidence; reproduce on Linux |
| A unit red only on Linux (0.45.0, SQLite `legacy_alter_table` differs between macOS and Linux Bun) | macOS cannot show it | Reproduce in `oven/bun:<pinned version>` with git installed and `safe.directory` set, from a directory under `$HOME` (Docker Desktop does not share `/private/tmp`); split a big unit group if the VM runs out of memory |

## Pushing

| Symptom | Cause | Fix |
|---|---|---|
| Push rejected non-fast-forward mid-release | A peer's push, or the `chore(release)` commit of a cut that went through | Fetch, rebuild the `release:` commit on the new tip, confirm it is still the pushed HEAD, re-check with `release:preflight --from tree`, push |
| A `release:` commit pushed, nothing happens | Another commit sits on top of it: the job reads the pushed HEAD's message | The release commit must be the tip; build it with `commit-tree` on the intended parent |
| `analyze-commits` computes the previous version, or a phantom MAJOR (0.41.0) | Local `main` lacks CI's `release:` and `chore(release)` commits, so the newest tag is unreachable | Branch from `origin/main` after a fetch, and check `git merge-base --is-ancestor <last tag> HEAD` |
| `analyze-commits` stops on "No release tag is reachable from HEAD" | A shallow clone, or tags not fetched. On a history whose root is newer than every tag, the count starts at the root commit instead | `git rev-parse --is-shallow-repository`, then `git fetch --unshallow origin` or `git fetch --tags origin`; never `--from` to silence it |
| A merge fails and the push still fires | `git merge … && git push` chained, or a no-op merge | Every push is its own command, after reading the merge's result |
| A tag recreated with `git tag -f` is not pushed | `git tag -f` makes a lightweight tag, which `--follow-tags` skips | Never re-tag: `bun run release` makes an annotated tag, and the ruleset lets nobody move or delete a `v*` tag once pushed |
| `Release Gates` refuses an unknown scope (0.24.0) | `PUBLIC_SCOPES` (`scripts/release/public-scopes.ts`) has no forward margin: the first release of a new engine area trips it | Add the scope through `repo-toolchain-architect`, then a new `release:` commit. Before a cut, `bun run analyze-commits --dry-run` prints it on its `Scope pre-flight` line |
| After a dead tag, a new `release:` push says there is nothing to cut | The count starts at the newest tag, dead or not, and a `ci:` or `chore:` repair bumps nothing | The release by hand (`github-recoveries.md` §By hand), or a real `fix:` in the window |

## After the tag

| Symptom | Cause | Fix |
|---|---|---|
| The Windows install smoke fails on the tag tree (0.48.1: `scoop bucket add` refused a backslash path) | A defect only GitHub's Windows runner sees, on a tag tree that cannot change | The next patch: `release: publish` for a product fix, by hand when the fix is release machinery only. Keep the dead tag. Prove a release-only job with its manual companion workflow before the next cut |
| Homebrew and Scoop stay on an old version while the release says new (0.28.0) | A failed ancestor skipped them: a job with no `if:` inherits `success()` over its whole chain | Back-fill through `update-taps-manual.yml` on the tag; a skipped job is never green |
| An upload to the release answers HTTP 422 | Published releases are immutable; only drafts accept uploads | Re-run the lane while it is a draft; once published, only the patch release |
| `gh release upload` 422 on an asset already present, `ENOTFOUND fulcio.sigstore.dev`, an un-draft 500 (0.47.0, five attempts) | GitHub transients | `gh run rerun --failed`. Do not cancel a run waiting for approval: a cancelled desktop lane blocks publication (since 0.51.1) |
| A run sits in `waiting` for hours | The `release` environment requires the maintainer's approval, several times per run (desktop builds, signing, publish, taps) | Tell the maintainer once nothing is red; never approve through the API, even when the token could |
| A desktop lane is red and `publish-release` fails, the release stays a draft (since 0.51.1) | Deliberate: a published release is immutable. Up to 0.51.0 it published anyway, and 0.43.0's red Linux lane left no `latest.json`, so no auto-update on any OS | Re-run the lane; the override is the maintainer's (`github-recoveries.md` §A red desktop lane). A release already published without its manifest needs the patch release |
| A `build-binary-*` job is red on "starts an app and runs a code step" (since 0.51.1) | The binary cannot start an app, as 0.51.0's Windows one could not: `--version`, `init` and `validate` never open the database | The step prints the server's log; route it. Nothing of that lane was uploaded |
| The desktop dry build is green, the release's desktop lane red | `desktop-build.yml` builds `main` unless told otherwise | Start it with `--ref` on the tree to release |
| Binary X prints X-1's notes in `sovrium changelog` | The binary was built from a tree whose embedded copy was not regenerated. `writeReleaseFiles` (`scripts/release/release-files.ts`) does it for both ways of cutting | Published: the patch release. Draft: the next patch too, since the tag's tree cannot change |
| The CI run of a release by hand is red, and its tag is already out | `bun run release` tags locally and the tag leaves with the commit, before CI has judged the tree; `release.yml` starts on the tag alone and does not wait for CI | Tell the maintainer before they approve the `release` environment: unapproved, no archive is signed and the release stays a draft, though `build-docker` has pushed the versioned image (`:latest` does not move). The tag never moves; the next patch replaces it |

## The Security tab after publish

| Symptom | Cause | Fix |
|---|---|---|
| CodeQL is read again after publish | The gate reads the last analysis GitHub has of `main`; the one of the `release:` commit is still running then | Read CodeQL once more after the tag. A critical or high alert on shipped code is the patch release; every new alert blocks the NEXT cut's gate until fixed or dismissed under the fix-SHA protocol |
| A dismissed alert comes back under a new number | A moved or edited line re-fingerprints | Route it again |
| A Dependabot alert is open although `main` has the patched version | Dependabot or the dependency snapshot has not rescanned | Wait for the rescan; never dismiss a Dependabot alert |

## Classifier denials already met

The harness permission classifier has denied: a `chore/snapshots-*` branch push
(0.45.0), a remote branch delete (0.46.0), a CodeQL dismissal with no fix SHA even with relayed
authorisation (0.48.1), a GitHub draft-release delete (0.48.2). Each is a maintainer item: report the
exact command and stop, never retry it another way. A new branch name avoids needing a delete.
