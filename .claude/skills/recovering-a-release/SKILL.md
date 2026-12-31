---
name: recovering-a-release
description: Use when a Sovrium release went wrong after the `release:` push — a red CI run before the tag, a refused push of the release commit, a `release.yml` run red or skipped after the tag (draft release, missing assets, Homebrew or Scoop behind, the one patch release) — or when a published release needs its post-publish verification. Reads the runs and logs, answers the tag question first, then names the recovery and who may take each step. Not for preparing a cut (the release-manager agent's phases 0 to 3).
argument-hint: '[vX.Y.Z]'
---

# Recovering a release

Version in question: `$ARGUMENTS` (a tag such as `v0.49.0`; empty means the newest one in flight).

A red release is diagnosed from its logs, placed on one side of the tag, and then recovered
with the path that side allows. This skill is the procedure. What binds on every release (the
standing release go and its limits, the hard stops, the routing table, the security fork, the
two-agent cap, the three local cut gates) lives in `.claude/agents/release-manager.md` and is
not restated here: when the two disagree, the agent prompt wins.

Detail, one level down:

- [`references/reading-runs.md`](references/reading-runs.md): the jobs of the `release:` run and of
  `release.yml`; the generic run, job and log reads are `reading-ci-logs`.
- [`references/github-recoveries.md`](references/github-recoveries.md): the exact commands for
  each post-tag and GitHub recovery.
- [`references/traps.md`](references/traps.md): failure modes already paid for, symptom to fix.
  Read it once per recovery, before acting.

## Who may take each step

A human or any agent may load this skill. Every step is marked:

| Mark | Meaning |
|---|---|
| (read) | Read-only. Anyone. |
| (go) | An outward action. `release-manager` takes it under the standing release go, and reports the command and its result. **Anyone else asks the maintainer first**, with the exact command. |
| (maintainer) | The maintainer's alone, whoever is running the recovery: report the exact command or decision, never take it, never route around it. |

The (maintainer) steps, wherever they appear: approving a deployment of the environment `release-cut` or
`release`; setting or deleting the variable `RELEASE_WITHOUT_FAILED_DESKTOP` of `release`; any change to
a ruleset, the App or an environment, "Disabled for one push" included; a manual version
(`bun run release <X.Y.Z>`); publishing a security advisory; rotating a credential; a command the
harness permission classifier denies, or a token that answers 403 (a denial is an answer: never retry
it another way or through a sub-agent).

A user or programme brief may narrow the go for one run ("don't publish anything", "no patch
release"); nothing widens it.

## Step 1: answer the tag question (read)

Everything depends on one fact: **does `vX.Y.Z` exist on GitHub?** Read it, never infer it from a run's
colour.

```bash
git ls-remote --tags https://github.com/sovrium/sovrium.git "refs/tags/vX.Y.Z"   # nothing: before the tag
gh release view vX.Y.Z --repo sovrium/sovrium --json isDraft,publishedAt,assets --jq '{isDraft,publishedAt,assets:(.assets|length)}'
gh release list --repo sovrium/sovrium --limit 5      # which release is marked Latest
```

| Tag | GitHub release | Zone | Go to |
|---|---|---|---|
| absent | none | before the tag | Step 2 |
| present | none | `release.yml` did not start, or its first job refused | Step 3 |
| present | draft, or a job red or skipped | the publication | Step 4 |
| present | published, Latest | done or wrong | Step 5, then Step 4's patch row if wrong |

## Step 2: red before the tag

Nothing was cut: the commit and its tag are pushed together or not at all, by the last step of `Cut the
Release`. The `release:` commit already on `main` is inert. This is the normal iteration path.

1. **Read the failing job** (read): `references/reading-runs.md`. Never push again blind.
2. **Classify** (read): *real* (reproduces, or fails the same on every retry: a red only CI shows is an
   environment difference, not a flake), *flaky* (passes one retry), or *GitHub* (a machine lost, a 5xx, a
   download that failed).
3. **Flaky or GitHub**: re-run the failed jobs (go), `gh run rerun <id> --repo sovrium/sovrium --failed`. The green
   ones keep their verdict. Record the flake.
4. **Real**: route it to its owner through the agent prompt's routing table, on a worktree branched from
   `origin/main`. Then push the fix with a NEW empty `release: publish` on top, first on a
   `chore/integrate-*` branch, then on `main` once its three required checks are green (go):
   `references/github-recoveries.md` §Push again. Never `--force`, never an amended `release:` commit.
5. **Count the fixes.** The same red after two distinct routed fixes is a hard stop of the agent prompt.

| What stopped it | Recovery |
|---|---|
| `Release Gates`: "may not start a release" | the push was not `RELEASE_ACTOR`'s: that account pushes a new `release:` commit |
| `Release Gates`: an open code-scanning alert | fix at source and push it BEFORE the next `release:` commit, so `main` is analysed again; a false positive is dismissed under the agent prompt's protocol (go). `unauthorised` is a token fault, never a pass |
| `Release Gates`: nothing to release, an unknown scope, an internal id | a commit description or `PUBLIC_SCOPES` (`scripts/release/public-scopes.ts`): `docs/infrastructure/release/release-script.md` |
| `Cut the Release` waits | (maintainer) approves `release-cut`. Read that every other job is green before asking |
| `Cut the Release`: `main` has moved | expected when someone pushed meanwhile. Push a new `release:` commit on the tip: what was tested is one commit, so it is never rebased |
| `Cut the Release`: the push is refused (`GH013`) | the App is not on a ruleset's bypass list, or has lost its `Contents` permission: (maintainer). Nothing was published. Then a re-run of the job is enough if `main` did not move |
| GitHub cannot cut it at all | the release by hand: `references/github-recoveries.md` §By hand |

## Step 3: a tag and no release

The tag exists and `release.yml` has no run, or its first job refused.

1. **No run at all** (read): `gh run list --repo sovrium/sovrium --workflow release.yml --limit 5`. A tag pushed with a
   job's own `GITHUB_TOKEN` starts nothing, and a tag on a commit that says `[skip ci]` starts nothing either.
   `release.yml` has no manual start, so the tag is dead: go to 3.
2. **The first job refused** (`Create GitHub Release`): the tag's commit is not on `main`. A `v-rehearsal-…` tag is
   refused on purpose: that is a rehearsal, not an incident.
3. **A tag never moves and is never deleted** (a ruleset holds it, with no bypass). The next patch replaces it: route the
   fix, then `release: publish` if the fix bumps something, or the release by hand if it is a `ci:` commit.

## Step 4: the publication

The tag started `.github/workflows/release.yml`. Read it first (read):
`references/reading-runs.md`. A red job is
diagnosed from its own log, then routed. **A skipped job is not a green one**: a failed
ancestor skips its dependants unless they carry an explicit `if:`.

| Situation | Recovery |
|---|---|
| The run is waiting on the `release` environment | (maintainer) approves it. Check nothing is red before asking; expect several approvals per run (desktop builds, signing, publish, taps). Never approve through the API. |
| A GitHub transient (an upload HTTP 422 on an asset already there, a 500 on un-draft, a sigstore DNS failure) | re-run the failed jobs (go): `gh run rerun <id> --repo sovrium/sovrium --failed`. Never cancel a run that is waiting for approval: a cancelled desktop lane blocks publication like a red one. |
| A desktop lane is red, cancelled or skipped: `publish-release` fails and the release stays a DRAFT | re-run the failed jobs (go). If the red reproduces, route it: the next version ships the fix and carries this one's notes. Publishing without that lane is the override `RELEASE_WITHOUT_FAILED_DESKTOP`, a GitHub setting only the maintainer decides and sets, never the release-manager: `references/github-recoveries.md` §A red desktop lane. |
| A `build-binary-*` lane is red: `sign-release` and `publish-release` are skipped, still a DRAFT | read its log, then re-run it (go) if it is a transient. Red on the step that starts an app (`smoke-binary-start.ts`), the binary is broken: route it. No override covers an engine lane, and a back-fill does not turn it green. |
| The build is broken on the tag's tree, or its embedded changelog is wrong, release still DRAFT | the tree of a tag cannot be repaired. Route the fix, then the next patch: `release: publish` if the fix bumps something, the release by hand if it is a `ci:` commit. Its release page carries the dead version's notes too: `release.yml` adds those of every version tagged and never published. Keep the tag; delete the dead draft (go) once the successor is published. |
| The release is PUBLISHED and wrong (embedded changelog, a broken asset, a critical or high CodeQL alert found by the post-publish scan) | published releases are immutable (uploads answer HTTP 422) and a shipped binary cannot be recalled: the ONE allowed patch release (go), through Step 2's loop with a real fix. A medium or low alert rides the next release. A failure of that patch release too is a hard stop. |
| Homebrew or Scoop not at the new version, the release published | dispatch `update-taps-manual.yml` on the release TAG (go; its `release` environment approval is (maintainer)). Point it at the LATEST published release only: an older one downgrades every install. |
| `verify-updater-manifest` red | the release is right, the address installed apps read is not: `sovrium.com/desktop/latest.json` does not serve this release's `latest.json`. The redirect is the website's own repository's; once repaired, re-run this job (go). |
| `verify-install-scripts` red | read its first failing assertion; route the script or the workflow to `repo-toolchain-architect`. |

Every command: `references/github-recoveries.md`.

## Step 5: verify the published release (read)

Both green means all of these, each read, never assumed:

1. **The cut**: the `release:` run succeeded and `vX.Y.Z` is an annotated tag on the
   `chore(release): X.Y.Z` commit (`release: X.Y.Z` when cut by hand), on `main`; `Release Gates`
   logged `Code-scanning verdict: alerts: N` (not `unauthorised`, not `skipped`).
2. **The publication**: `gh release view vX.Y.Z --repo sovrium/sovrium` is published (not draft) and
   Latest, with every expected archive and its `.sha256`, the desktop installers and `latest.json`;
   `update-homebrew`, `update-scoop`, `verify-install-scripts`, `verify-updater-manifest` and
   `build-docker` SUCCEEDED (not skipped). Published by the desktop override, `latest.json` names
   only the platforms that built: report the missing ones, from the run summary.
3. **The embedded changelog**: `git show --stat vX.Y.Z` lists
   `src/infrastructure/assets/embedded-changelog.generated.json`. On a binary DOWNLOADED from the
   release, with `SOVRIUM_DISABLE_NETWORK=1`: `sovrium changelog X.Y.Z` equals the release body
   (less the "Also in this release" sections of versions never published), and
   `sovrium changelog --list` lists X.Y.Z first, marked current.
4. **From outside**: the published `CHANGELOG.md` on GitHub reads as the dry run did; the
   downloaded binary boots (`SOVRIUM_ALLOW_DEV_KEY=1 ./sovrium --version`, `init`, `start`,
   `/api/health` 200); the Homebrew formula and the Scoop manifest name the new version;
   `ghcr.io/sovrium/sovrium:X.Y.Z` exists.
5. **Issues**: every GitHub issue the window's commits close with `Closes #N` is closed, with a comment
   that names the version (`Tell the closed issues`).
6. **The Security tab** (the agent prompt's "Security tab sweep"), once `main`'s release commit is
   analysed. A dismissed alert that reappears under a new number means its fix did not
   hold.
7. **Data loading**: re-measure the counts on the published binary and report them beside the
   preflight's.

Then the close-out (go): delete stale drafts that are not an abandoned version's successor-pending
draft, and stale `chore/integrate-release-*` and `chore/snapshots-*` branches; remove the worktrees
the recovery created.

## Report

The tag answer with the commands that produced it; each run read (its id and URL) with the failing job and the log lines that decided the classification; the
recovery taken, one line per outward action with its command, its result and the state read
back; every (maintainer) item with the exact command or decision; "not verified" wherever a check
was not run.
