# Recovery commands

The commands behind `SKILL.md` Steps 2 to 4. Each outward command carries its mark from
`SKILL.md` ("Who may take each step"): (go) is `release-manager`'s under the standing release go
and anyone else's only on the maintainer's say-so; (maintainer) is never taken by anyone else. Run
every push as its own command and verify it before the next; never chain one after a merge with
`&&`, never `--force`. `P` is the primary checkout:
`P=$(git worktree list | head -1 | awk '{print $1}')`.

**Contents:** Push again · By hand · Delete a dead draft · Back-fill a DRAFT release's assets · Homebrew and Scoop · Re-run GitHub jobs · A red desktop lane · Desktop dry build

## Push again

CI reads the message of the pushed HEAD, so the `release: publish` commit must be the tip: with anything on top of it,
nothing is cut. `F` is the fix branch, built on `origin/main` after a fetch (go):

```bash
R=$(git -C "$P" commit-tree "$F^{tree}" -p "$F" -m "release: publish")
git -C "$P" log --oneline origin/main.."$R"                                # exactly the fix and the release commit
git -C "$P" push origin "$R:refs/heads/chore/integrate-release-<n>"        # a new name each time
gh run list --repo sovrium/sovrium --commit "$R" --limit 5                 # CI Result, Secret Scan, Public Content green
git -C "$P" push origin "$R:main"
```

Building it with `commit-tree` keeps a peer's unpushed work on local `main` out of it. A push refused as non-fast-forward
means `main` moved: fetch, rebuild on the new tip, and wait for the checks again. A push refused by a ruleset names the
check it lacks.

## By hand

For a repair that is a `ci:` commit, which bumps nothing, or when `ci.yml` cannot cut. The version and the message are the
maintainer's; so is the ruleset change.

```bash
bun run release patch --message "What a reader should know" --dry-run
bun run release patch --message "What a reader should know"
git push --atomic origin main --follow-tags       # needs the ruleset "main: checks" Disabled for this push
```

(maintainer) sets the ruleset back to **Active** at once; read it back: `gh api repos/sovrium/sovrium/rulesets`. CI sees the tag
on the commit and cuts nothing more.

## Delete a dead draft

(go), only once its successor is published. Never with `--cleanup-tag`: the tag stays.

```bash
gh release view vX.Y.Z --repo sovrium/sovrium --json isDraft --jq .isDraft   # must print true
gh release delete vX.Y.Z --repo sovrium/sovrium --yes
```

The harness classifier may deny this: give the maintainer the command verbatim.

## Back-fill a DRAFT release's assets

(go). Last resort, for an asset missing from the draft although its lane is GREEN and a re-run of that
lane did not restore it. It never unblocks a red lane: `publish-release` reads the lanes' results, not
only the assets, so re-run the lane instead. A local build also matches neither the signature nor
the combined checksums the run made. Drafts accept uploads; a published release answers HTTP 422.
Build from the TAG tree, which carries the version and the release-time embedded assets (local `main`
may not):

```bash
git -C "$P" worktree add --detach ../sovrium-backfill-vX.Y.Z vX.Y.Z
cd ../sovrium-backfill-vX.Y.Z && bun install --frozen-lockfile        # a real install, never a symlink
bun run build:binary -- --target <target>                             # one per missing archive
```

Package exactly as `.github/workflows/release.yml` does for that lane (read its archive and
`.sha256` steps: asset names use `darwin-*` / `linux-*` / `windows-*`), sign it the way
`sign-release` would if the lane is a signed one (a signing key is the maintainer's; an asset that
cannot be signed here is a maintainer item), then:

```bash
gh release upload vX.Y.Z <archive> <archive>.sha256 --repo sovrium/sovrium --clobber
gh release view vX.Y.Z --repo sovrium/sovrium --json assets --jq '.assets[].name'   # every archive present
```

Un-drafting is `publish-release`'s job; re-run it (`gh run rerun <id> --repo sovrium/sovrium --job <job_id>`)
rather than `gh release edit --draft=false` by hand, so its checks run. Remove the back-fill
worktree afterwards.

## Homebrew and Scoop

(go) to dispatch; the `release` environment approval is (maintainer). Dispatch on the release TAG,
never `main` (the environment admits `v*` tags only), and only for the LATEST published release:
the workflow compares no versions, and an older one downgrades every install.

```bash
gh workflow run update-taps-manual.yml --repo sovrium/sovrium --ref vX.Y.Z -f version=X.Y.Z -f dry_run=true
gh workflow run update-taps-manual.yml --repo sovrium/sovrium --ref vX.Y.Z -f version=X.Y.Z -f target=both
```

It refuses a release still in draft (the generators fetch `.sha256` assets unauthenticated, and
GitHub 404s draft assets). A tag older than the workflow cannot run it;
the fallback is the generators by hand, then a commit to each tap repository (go):
`bun run scripts/build/update-homebrew-formula.ts --version X.Y.Z --output <scratch>/sovrium.rb`
into `sovrium/homebrew-tap` `Formula/sovrium.rb`, and
`bun run scripts/build/update-scoop-manifest.ts --version X.Y.Z --output <scratch>/sovrium.json`
into `sovrium/scoop-bucket` `bucket/sovrium.json`.

The Windows install smoke has the same kind of companion, `smoke-windows-install-manual.yml`. A
manual workflow is dispatchable only once its file is on `main`.

## Re-run GitHub jobs

(go):

```bash
gh run rerun <run_id> --repo sovrium/sovrium --failed           # failed jobs and their dependants
gh run rerun <run_id> --repo sovrium/sovrium --job <job_id>      # one job (databaseId from --json jobs)
```

Only for a transient. A red that reproduces on re-run is a defect: route it. The artifacts the jobs
exchange last one day; after that only a full re-run works, and its `release` job creates the release
again, so delete the old draft first (go), keeping the tag.

## A red desktop lane

It blocks publication. Re-run with `--failed`: the green lanes' work is kept. Also the way out when the
lanes are green and `latest.json` is missing (`assemble-updater-manifest` red), where the override does
not apply.

The override publishes without the failed lane, for an engine fix that cannot wait: the variable
`RELEASE_WITHOUT_FAILED_DESKTOP` of the GitHub `release` environment, holding the exact tag (`true` does
nothing). Deciding, setting and deleting it are (maintainer): hand over the commands of
`docs/infrastructure/release/release-script.md` §"What a failed desktop lane does to the release", with
the cost. Platforms left out find no update until a release builds them again; with no green lane there
is no `latest.json` and no app updates. Once it is set, re-run the `Publish GitHub Release` job alone
(go); its approval is (maintainer). `MISSING: <installer>.sig` there means a lane failed after uploading
that installer: it has to leave the draft (`gh release delete-asset <tag> <installer>`, maintainer: the
standing go does not name it) before the re-run.

## Desktop dry build

(go) `gh workflow run desktop-build.yml --repo sovrium/sovrium` runs five jobs: the four
desktop lanes, and `macOS engines, one machine`, which builds both macOS engines one after the other
under the release's time limit. It publishes nothing and touches no tag. Add `--ref <branch>` to build
another tree than `main`'s.
