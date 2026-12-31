# Releases

A release is cut on GitHub by `Release Gates` and `Cut the Release`, the last jobs of `.github/workflows/ci.yml`.
The tag they push starts `.github/workflows/release.yml`, which builds the 5 binaries and the 4 desktop
installers, signs them and publishes. **Nothing goes to npm**, ever.

`scripts/release/release.ts` is the same release by hand, for when that path is broken.

## Cutting a release

```bash
bun run release:preflight                   # CI's gates, on this machine, in order
git commit --allow-empty -m "release: publish"
git push origin HEAD:refs/heads/chore/integrate-release   # wait for its three required checks
git push origin main                                       # the same commit
```

The branch comes first because the ruleset on `main` refuses a commit no check has seen. Only a commit whose
message starts with `release:` cuts anything: a `feat:` on `main` never releases by itself.

| Job               | Waits for                                    | Does                                                                                                                                                                       |
| ----------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Release Gates`   | nothing: a red is known in minutes           | refuses anyone but `RELEASE_ACTOR`; refuses an open code-scanning alert that blocks; runs `analyze-commits.ts`, decides the version, prints the changelog to approve       |
| `Cut the Release` | `CI Result`, then the maintainer's approval  | refuses if `main` moved; regenerates the spec progress; runs `cut-release.ts`; commits `chore(release): X.Y.Z`; tags `vX.Y.Z`; pushes both or neither with the App's token |
| `release.yml`     | the tag, then its own environment's approval | [below](#what-the-tag-starts-releaseyml)                                                                                                                                   |

`Tell the closed issues` then writes the version on each GitHub issue a `Closes #N` closed. It never turns red: the
release is out.

`scripts/release/release-files.ts` holds the list of files a release writes, for both ways of cutting one: the version
in every manifest, `CHANGELOG.md` and its embedded copy, the lockfile, the license's Change Date and the copyright
years, the desktop's notices. No schema is exported: the OpenAPI document is served at `/api/openapi.json`, and
`schemas/` is held current by its own check.

**If `main` moved during the run**, nothing was cut. Push a new `release:` commit on the tip. What was tested is one
commit, so it is never rebased.

**No loop.** The release commit starts CI again, and does not begin with `release:`. It must not say `[skip ci]`
either: GitHub would skip `release.yml` too, because the tag is on that commit.

### Identities and secrets

| Name                      | Where                               | Used for                                                                        |
| ------------------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| `RELEASE_ACTOR`           | repository variable                 | the only login that may start a cut                                             |
| `RELEASE_APP_CLIENT_ID`   | repository variable                 | the GitHub App that pushes the commit and the tag                               |
| `RELEASE_APP_PRIVATE_KEY` | secret of environment `release-cut` | the App's key; the token made from it can write contents and expires in an hour |
| the signing and tap keys  | secrets of environment `release`    | [the list](#github-settings-this-workflow-assumes)                              |
| `CODE_SCANNING_TOKEN`     | the job's own token                 | reading the alerts; a laptop falls back to `gh auth token`                      |

An App, because a tag pushed with the job's own `GITHUB_TOKEN` starts no workflow.

### Rehearsing a cut

On the Actions page: **CI → Run workflow → `main`**, with **rehearse_release** ticked. It runs everything above on
the current `main`, then, after the approval, pushes a tag `v-rehearsal-<run>-<attempt>` on a commit that is
**not on `main`**. `release.yml` starts on it, and its first job refuses it ("which is not on main"): no
draft, no build, no signature. The tag stays, because the tag ruleset lets nobody delete one. It misleads no tool:
each looks for `v` followed by a digit, or for the latest release.

It proves the variables, the environment, its approval, the App's key, the version, the changelog and every file a
release writes. It does not prove that the App passes the rulesets of `main`: only a real cut does. If `main` refuses
the App, the push is atomic: no tag, no commit, nothing published.

## What the version and the changelog are made of

| Prefix                                                             | Bump  | Section                  |
| ------------------------------------------------------------------ | ----- | ------------------------ |
| `feat:`                                                            | minor | Features                 |
| `fix:`                                                             | patch | Bug Fixes                |
| `perf:`                                                            | patch | Performance Improvements |
| `!` after the type, or `BREAKING CHANGE:` in the body              | major | BREAKING CHANGES         |
| `chore:`, `docs:`, `style:`, `refactor:`, `test:`, `ci:`, `build:` | none  | none                     |

Merge commits, `release:` and `chore(release):` commits, `[TDD]` commits and Dependabot's are left out.

There is **one** changelog, `CHANGELOG.md`, written for the people who run Sovrium. A commit is in it when both hold:

1. it touches a **product path** (`PRODUCT_PATH_PREFIXES` and `PRODUCT_PATH_FILES` in
   `scripts/release/analyze-commits.ts`). The files decide, never the scope: nobody forgets a path;
2. its type is `feat`, `fix` or `perf`, or it is a breaking change.

The bump is counted on every commit, listed or not.

`bun run analyze-commits --dry-run` prints the version, the section, and what it left out. It exits 1 when a line
names an internal id or an unknown scope (`scripts/release/public-changelog-internal-ids.ts`,
`public-scopes.ts`): reword the commit before it is pushed. For a commit already on `main`,
add its full SHA with a reason to `PUBLIC_CHANGELOG_EXCLUSIONS` (`scripts/release/public-changelog-exclusions.ts`). Never
edit `CHANGELOG.md`: `Generated Assets Drift` compares it with the copy in the binary.

**A breaking change that shipped without its marker**: land a follow-up commit typed with `!`, whose `BREAKING CHANGE:`
footer says it for a stranger, and exclude the original. Procedure:
`docs/architecture/claude-md/commits-and-releases.md`.

### Where the count starts

From the newest `v*` tag that HEAD descends from. When there is none because the history is new, the tag of the
version in `package.json` exists and shares no commit with HEAD: the count then starts at the root commit, and that
version is the one that is bumped. Anything else (a shallow clone, two roots, no such tag) is an error, never a guess.
`analyze-commits.test.ts` proves it on a history made for the test.

### A release that crosses a new root commit

A root commit holds none of the commits a pending release is made of, so the release travels in the tree:

```bash
bun run release:carry           # on the old history: writes scripts/baselines/carried-release.json; commit it
bun run release:carry --check   # is the committed file what this history says? exit 1 if not
```

The file holds the last release's tag, the bump, the issues it closes and the changelog's lines, filtered and scrubbed. It
holds no commit. `analyze-commits.ts` reads it only when the count starts at the root commit: it adds the file's lines to
those of the commits made since, keeps the higher bump, and dates the section on the day of the cut. The heading of that
section links to the release page: the two versions share no history to compare. The next release has its compare link. It
refuses a file that starts at another release than `package.json`'s, and the command refuses a line that must not publish.
The release that uses the file removes it. `carried-release.test.ts` proves it on a history made for the test.

Once the file is committed and checked, the rows of `PUBLIC_CHANGELOG_EXCLUSIONS` that guard this release have done their
work: the count that starts at the root commit reads the file and none of them, so they can leave before the root commit is
made. On the old history they still count. Without them, `--check` fails there and a second `release:carry` would write the
lines they hold back, so put them back first if the release has to be carried again.

## Before a release: `bun run release:preflight`

The maintainer also runs a private check before each push to `main`; a contributor has nothing to do for it.

```bash
bun run release:preflight --dry-run         # the stages and their exact commands
bun run release:preflight                   # run them; stop at the first FAIL
bun run release:preflight --from codeql     # resume at a stage
bun run release:preflight --continue        # run every stage, report every FAIL
bun run release:preflight --skip-regression # iterate without the hour-long suite
```

Each stage prints one `[preflight] <stage>: PASS|FAIL (<secs>s)` line, and those lines are the gates of the cut. The
full output is in `<tmpdir>/sovrium-preflight-*/<stage>.log`; the list is in `scripts/release/preflight-stages.ts`.

- **`tree`** refuses when `origin/main` holds commits HEAD does not: the push would carry a tree nobody tested.
- **`codeql`** waits, up to 20 minutes, until GitHub has analysed `main`'s current commit, then runs the code-scanning
  gate. A refused or skipped answer is a FAIL.
- **`configs`** and **`migrations`** run the matching steps of `ci.yml`, read out of the file.
- **`perf-counts`** is the one place PostgreSQL's counts are held: CI's `Performance Check (counts)` runs SQLite.
- **`regression`** builds `./sovrium` and runs the whole `@regression` suite on it (`release-manager` only). It reads the log
  with `scripts/release/regression-log.ts`, which also fails on errors outside a test, tests that did not run and a
  missing summary.

Not covered: the desktop installers and the Windows binary, which only GitHub's machines build.

### The code-scanning gate

`scripts/quality/check-code-scanning-alerts.ts` refuses a release while an alert of severity error, high or critical is
open on `main`. It reads the last analysis GitHub has, not one of the `release:` commit, whose own is still running.

- **GitHub down** (5xx, time-out): a warning, and the release goes on. **Token refused** (401, 403) or missing: red.
- An alert closes when the fix reaches `main` and is analysed. A false positive is dismissed with a comment that says why
  (`gh api -X PATCH repos/sovrium/sovrium/code-scanning/alerts/<n> -f state=dismissed -f dismissed_reason="false positive"
-f dismissed_comment="…"`). A dismissal does not last: a moved line opens a new alert.
- Each run prints one line, `Code-scanning verdict: alerts: N | unauthorised | skipped`.

## A release by hand

For when `ci.yml` cannot cut one, or for a tag whose `release.yml` died and whose repair is a `ci:` commit, which bumps
nothing: a tag never moves, so the way out is the next patch.

```bash
bun run release patch --message "What a reader should know"   # or minor, major, 1.2.3; --dry-run previews
git push --atomic origin main --follow-tags
```

When the tree [carries a release](#a-release-that-crosses-a-new-root-commit), the notes are the carried ones, the message
is not used, and any other version than theirs is refused.

It refuses a branch other than `main`, a modified tree, a tag that exists and a version that is not greater. It writes the
same files as CI, commits `release: X.Y.Z` and tags; it pushes nothing. CI then sees the tag on the commit and cuts nothing
more.

The ruleset "main: checks" lets the App alone push a commit no check has seen, so a release cut by hand is pushed by the
repository's administrator.

## Version Sync — the Desktop Shell

The root `package.json` is not the only manifest carrying the release version. The desktop shell ([ADR-036](../../architecture/decisions/036-desktop-app-local-development-environment.md)) adds three more, and they decide what the installer, the Windows file properties and the updater manifest report:

| File                                | Carries                        | Written by                |
| ----------------------------------- | ------------------------------ | ------------------------- |
| `desktop/package.json`              | `version`                      | `sync-desktop-version.ts` |
| `desktop/src-tauri/Cargo.toml`      | `[package] version`            | `sync-desktop-version.ts` |
| `desktop/src-tauri/Cargo.lock`      | the `sovrium-desktop` entry    | `sync-desktop-version.ts` |
| `desktop/src-tauri/tauri.conf.json` | `"version": "../package.json"` | **nobody — it is a pin**  |

The fourth row is the design, not an omission. Tauri 2's `version` accepts a path to a `package.json` as well as a literal, so the installer version follows `desktop/package.json` and there is one fewer number to sync. That makes the FIELD the thing worth gating: a literal there compiles, bundles, and then stops tracking the release forever with nothing else noticing.

Both release paths run the sync immediately after bumping the root manifest — both call `scripts/release/release-files.ts` — and stage `desktop/` in the release commit. The script no-ops when `desktop/` is absent.

```bash
bun run scripts/release/sync-desktop-version.ts               # from the root package.json
bun run scripts/release/sync-desktop-version.ts --version 1.2.3
bun run scripts/drift/check-desktop-version-drift.ts          # the gate
```

**It invokes no cargo.** A release should not need a Rust toolchain, and a text rewrite of the one `version =` line inside the one `[[package]]` block is byte-for-byte what `cargo update -p sovrium-desktop` would have written. Every rewrite asserts it matched exactly once and fails the step otherwise — `version =` appears once per dependency table in `Cargo.toml` and once per crate in `Cargo.lock`, so an unanchored `sed` rewrites the wrong line and reports success.

`Desktop Version Drift` (in the Global Drift Check gate, skip flag `--skip-desktop-version-drift`) is what catches a bump that lands without the sync. It passes on a tree with no `desktop/` at all and fails on a tree with some of the four manifests but not all.

## Staging the Sidecar

The desktop bundle embeds the engine binary as a Tauri **sidecar**. `bundle.externalBin: ["sovrium"]` makes Tauri look for `desktop/src-tauri/sovrium-<target-triple>` — `sovrium-aarch64-apple-darwin`, `sovrium-x86_64-pc-windows-msvc.exe`, and so on. The file is never committed (it is gitignored, ~100 MB per platform); the release job puts it there.

```bash
# The release job, per platform, before `tauri build`:
bun run scripts/build/stage-desktop-sidecar.ts --from ./sovrium-darwin-arm64

# A local check, which only needs `externalBin` to RESOLVE:
bun run scripts/build/stage-desktop-sidecar.ts --placeholder
```

The triple comes from `rustc -vV`'s own `host:` line rather than from a shell expression, so the name cannot disagree with the compiler that reads it; `--triple` overrides for a cross build.

**`--placeholder` exists because `tauri-build` resolves `externalBin` during `build.rs`.** A missing sidecar therefore fails `cargo check`, not just `tauri build` — which would make the Rust side unverifiable on any machine that has not built the engine, including every fresh clone. The stub opens with a refusal message rather than a Mach-O/PE header, is never written over a real binary, and announces itself on stderr every time. It must never be published, because publishing a stub under the engine's own name is how a build assembles an installer around an empty box.

**On macOS the sidecar must be signed on its own, with `desktop/src-tauri/entitlements.plist`, BEFORE `tauri build`, and that signature is the one that ships.** JavaScriptCore is a JIT: without `allow-jit` the sidecar still starts and serves, but with its JIT off, about seven times slower on CPU-bound work (measured 2026-10-29; [ADR-036 A3](../../architecture/decisions/036-desktop-app-local-development-environment.md#a3-2026-10-29--the-engines-jit-entitlement-is-measured-not-recommended-records-a-fact-under-d8)). `desktop/tauri-cli.ts` hands the engine to the bundler as a plain file (`bundle.macOS.files`) rather than an external binary on macOS, so Tauri does not sign it again with the shell's minimal `shell.entitlements.plist`; the signing step therefore keeps `--options runtime --timestamp`, which notarization needs on every Mach-O and which nothing later adds. The wrapper refuses a signed build whose staged engine lacks `allow-jit`.

## Checksums

`scripts/build/generate-checksums.ts` writes a `shasum -a 256` -compatible file for a directory of release artifacts. `--pattern` is repeatable and defaults to `sovrium-*.tar.gz`; patterns are matched separately so an empty one is reported **by name** rather than hidden inside a non-empty union. Zero matches is fatal.

```bash
bun run scripts/build/generate-checksums.ts --dir ./release --output checksums.txt
bun run scripts/build/generate-checksums.ts --dir ./release \
  --pattern 'Sovrium-*.dmg' --pattern '*.AppImage' --pattern '*.deb'
```

`.github/workflows/release.yml` still hashes the binary tarballs inline with `shasum`; the script is the reusable form the desktop installers need.

A checksum proves integrity, never authenticity: it is fetched from the same
release a tamperer would edit. Authenticity comes from the build provenance
attestations every lane emits (the five CLI archives, the combined
`sovrium-<v>-checksums.txt`, the desktop installers, the Docker image), and from
the release key's Ed25519 signatures (`<asset>.sig`) over the five archives AND
the combined checksums file. How a user checks them:
[verifying-downloads.md](./verifying-downloads.md).

The combined `sovrium-<v>-checksums.txt` is the per-lane `.sha256` files run
through `sort -u` — they overlap (a desktop lane lists the versioned and the
version-less name of one installer), and a plain concatenation repeated entries —
and `aggregate-checksums` fails when one file name carries two DIFFERENT hashes,
because `sha256sum -c` would pass whichever line it read first. The file and its
`.sig` are required assets of `publish-release`.

## What the tag starts: `release.yml`

Started by the release's tag. Creates the GitHub Release, builds the 5 platform binaries with checksums, and builds the **4 desktop installers** around them. It does not publish anything to npm.

**Permissions are per job; the top level grants nothing** (`permissions: {}`).
A job holds only what its own steps do, so a compromised third-party action in a
tap push cannot rewrite the release, push an image or mint an
OIDC token:

| Job                                  | Permissions                                                                   | Environment | Why                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------- |
| `release`                            | `contents: write`                                                             | —           | refuses a tag not on `main`, then `gh release create --draft`         |
| `submit-dependency-snapshot`         | `contents: write`                                                             | —           | the dependency-graph snapshot; behind `release`                       |
| `build-binary-{macos,linux,windows}` | `contents: write`, `id-token: write`, `attestations: write`                   | —           | build, upload UNSIGNED archives + `.sha256`, attest; no secret        |
| `build-desktop`                      | `contents: write`, `id-token: write`, `attestations: write`                   | `release`   | the Apple/Azure code-signing credentials sign inside the bundler      |
| `aggregate-checksums`                | `contents: write`, `id-token: write`, `attestations: write`                   | —           | combined file (`sort -u`, one hash per name), attest it               |
| `sign-release`                       | `contents: write`                                                             | `release`   | the ONLY job with the archive key and the Tauri updater key           |
| `assemble-updater-manifest`          | `contents: write`                                                             | —           | `latest.json` from `sign-release`'s signatures; no key                |
| `publish-release`                    | `contents: write`                                                             | `release`   | un-drafts the release: the reviewer's last look                       |
| `build-docker`                       | `contents: read`, `packages: write`, `id-token: write`, `attestations: write` | —           | GHCR push of the VERSIONED tag, Sigstore attestation of the digest    |
| `tag-docker-latest`                  | `contents: read`, `packages: write`                                           | —           | moves `:latest` to that index, only after `publish-release`           |
| `update-homebrew`, `update-scoop`    | `contents: read`                                                              | `release`   | push the tap / bucket with `HOMEBREW_TAP_TOKEN`                       |
| `verify-install-scripts`             | `contents: read`                                                              | —           | compare `sovrium.com/install{,.ps1}` with the release, `github.token` |
| `verify-updater-manifest`            | `contents: read`                                                              | —           | compare `sovrium.com/desktop/latest.json` with the release's          |

`update-taps-manual.yml`'s one job is in `environment: release` too: it pushes
with the same tap token.

**`Workflow Pins` rule (c) holds the environment column.** A GitHub job that
reads `SOVRIUM_RELEASE_SIGNING_KEY`, `TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]`,
`HOMEBREW_TAP_TOKEN`, `SCOOP_BUCKET_TOKEN` or any `APPLE_*` / `AZURE_*` secret
without `environment: release` fails the gate, as does a workflow-level `env:`
naming one or `secrets: inherit`.

**No key enters a build.** The CLI lanes upload unsigned archives; `tauri build`
signs its updater payloads with a THROWAWAY key generated in the step (it refuses
`createUpdaterArtifacts` without one) and those `.sig` files are dropped.
`sign-release` then downloads the archives, the combined checksums, the desktop
installers and the five updater payloads as workflow artifacts and signs them from
a sparse checkout with
**no `bun install`**: `scripts/build/sign-asset.ts` and
`scripts/build/sign-tauri-updater.ts` import `node:` built-ins only, and a unit
test fails on any other import. Each key is in the `env:` of the one step that
uses it. So no cargo build script, proc macro, npm plugin or `bun install`
lifecycle script ever shares a process with a release key.

`sign-tauri-updater.ts` writes Tauri's own format (a minisign box, prehashed
Ed25519, trusted comment `timestamp:<t>\tfile:<name>\tversion:<v>` — the
version-bound form `tauri build` writes) and verifies every signature against
`plugins.updater.pubkey` in `desktop/src-tauri/tauri.conf.json` before writing it:
a secret that is not the key installed apps trust is refused, not published.
The installed app sets `plugins.updater.requireSignedVersion`, so it reads that
`version:` field and refuses an update whose `latest.json` announces another
version: the manifest itself is not signed, and without the flag a crafted one
could pair a new version number with an older, genuinely signed payload.
`cargo test` (`the_updater_requires_the_signed_version`, `desktop/src-tauri/src/updater_tests.rs`)
asserts the flag through the plugin's own parser.

**What `sign-release` signs with the release key** (`sign-asset.ts`, one
`<asset>.sig` each, the format `verifying-downloads.md` documents):

| Asset                                                                  | When                        |
| ---------------------------------------------------------------------- | --------------------------- |
| the five CLI archives                                                  | always                      |
| `sovrium-<v>-checksums.txt`                                            | when it was aggregated      |
| `install.sh`, from the tag's tree, uploaded as a release asset as well | always                      |
| `install.ps1`, the same way (its Windows twin)                         | always                      |
| the five versioned desktop installers and the two `.app.tar.gz`        | their desktop lane is green |
| the five version-less installers (a copy of the versioned signature)   | their desktop lane is green |

`publish-release` requires every one of those signatures (for the installers, those
the release carries) before it un-drafts. Every `.sig` on a release is
therefore a release-key signature: the updater's minisign signatures stay out of
the release assets, since their one reader, the updater, gets them in `latest.json`.

**The Homebrew formula and the Scoop manifest are written from a verified hash.**
`update-homebrew-formula.ts` and `update-scoop-manifest.ts` take each sha256 from
`fetchChecksum` (`scripts/lib/release-checksums.ts`), which downloads the archive and
its `.sig`, and returns the published hash only when it is 64 hex characters, equals
the digest of the downloaded archive, and the signature verifies against
`EMBEDDED_RELEASE_SIGNING_KEYS`. Any of those failing throws before a tap file is
written; only a network or HTTP failure is retried. The Scoop template's
`autoupdate` names the per-version `.sha256` for the same reason: a manifest Scoop
regenerates on its own never carries a URL without a hash.

**`sovrium.com/install` is compared with the released `install.sh`.** The website
builds it from the release it pins, preferring that release's `install.sh` asset,
byte for byte. `verify-install-scripts` downloads this release's asset and the served
script: equal is green, equal to the previous release's is a warning (the website has
not bumped its pin yet), anything else is red, with the diff in the log.

`sovrium.com/install.ps1` gets the same comparison against the `install.ps1`
asset, except that a failed fetch is a notice, not a warning: the website does not
serve it yet, and the documented Windows one-liner reads the GitHub release asset
(`releases/latest/download/install.ps1`) meanwhile.

**Each native binary starts an app before anything of its lane is uploaded.**
`scripts/build/smoke-binary-start.ts --exe <binary>` runs in `build-binary-macos`,
`build-binary-linux` (x64) and `build-binary-windows`: it starts the binary in an empty
folder on the default SQLite database, then asks for `/api/health`, the app's one page and
an automation whose answer comes from a code step. 0.51.0's Windows binary passed every
check of the time and could not start an app: `--version`, `init` and `validate` never open
the database. `publish-release` needs the three jobs, so a red leaves the release a draft.
On a failure the step prints the server's log.

**The Windows installs are smoke-tested before publication.** `smoke-windows-install`
(`windows-latest`, after `build-binary-windows` and `sign-release`) installs the
archive through Scoop, from a local bucket holding the manifest
`update-scoop-manifest.ts --archive --url` renders, and through the signed
`install.ps1 -FromDirectory`; after each it rebuilds `PATH` from the registry, as a
new terminal does, and runs `sovrium --version`, `sovrium init` and
`sovrium validate`. It also runs `scripts/build/install-ps1.test.ts` under Windows
PowerShell 5.1 and checks that `install.ps1` refuses an archive whose checksum was
rewritten but whose signature no longer verifies, on the signature's own error
message. `publish-release` needs it, so a red smoke keeps the release a recoverable
draft.

Its steps live in ONE file, the reusable `.github/workflows/smoke-windows-install.yml`
(`on: workflow_call`, input `tag`), which takes the archive and the signed install
files as two artifacts, `cli-archive-windows-x64` and `windows-install-signed`.
`release.yml` calls it on the artifacts its own run built and signed;
`.github/workflows/smoke-windows-install-manual.yml` calls it on demand, after a
`fetch` job (the only one with `contents: write`, which GitHub requires to read a
draft) downloads the same four files from an existing release, draft included:

```bash
gh workflow run smoke-windows-install-manual.yml --repo sovrium/sovrium -f tag=v0.48.1
```

That is how a fix to the smoke test is proven on a red release's draft: re-running
that release replays the tag's own copy of the test. The manual run uses no secret
and no `release` environment, and publishes nothing. The scripts it runs (the Scoop
manifest generator, the verifier test) come from `main`; the installer under test is
the release's signed `install.ps1`.

`scoop bucket add` takes a Git URL, never a Windows path: Scoop's
`Convert-RepositoryUri` (`lib/buckets.ps1`) requires a `/` or an `@`, so the local
bucket is named by its `file:///D:/a/_temp/sovrium-bucket` URL. v0.48.1's first run
passed `D:\a\_temp\sovrium-bucket` and was refused as "not a valid Git URL".

**The tag must be on `main`.** `release`, which every other job depends on,
fetches `origin/main` and fails unless `git merge-base --is-ancestor $GITHUB_SHA
origin/main`. A release pushes `main` and the tag together, on the same commit, so a real release always passes; a `v*` tag on any other
commit builds nothing.

#### GitHub settings this workflow assumes

The workflow references `environment: release`, and GitHub creates an environment
of that name, **unprotected**, the first time a run references it. The
protection is settings, and these are the maintainer's (none can be set from a
workflow, an agent or this repository):

1. **Environment `release`** (Settings → Environments → `release`):
   - **Required reviewer**: the maintainer (and a second one when there is one).
     "Prevent self-review" stays off while the maintainer is the only reviewer.
   - **Deployment branches and tags**: selected tags only, pattern `v*`.
   - **Environment secrets** — every release secret lives HERE and the
     repository-level copy is **deleted** (an environment does not hide a
     repository secret from a job outside it):
     `SOVRIUM_RELEASE_SIGNING_KEY`, `TAURI_SIGNING_PRIVATE_KEY`,
     `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `HOMEBREW_TAP_TOKEN`,
     `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`,
     `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_P8`, `AZURE_CLIENT_ID`,
     `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`, `AZURE_SIGNING_ENDPOINT`,
     `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`.
     `TEMPLATES_PUBLISH_TOKEN` is no longer read by any workflow: the template
     repositories it wrote were retired in 0.48.1 (ADR-038 A3), so the secret
     can be deleted from the environment. `Workflow Pins` still gates the name,
     so a job that brings it back lands inside the environment. The manual tap
     workflow must be dispatched from a `v*` tag, since the environment admits
     only those refs.
2. **Rulesets** on `main` and on `v*` tags: [below](#rulesets).
3. **Actions → General → Workflow permissions: Read repository contents**
   (the default token is read-only; every write is a per-job `permissions:`).
4. **Organization: require two-factor authentication.**
5. **Release immutability: on** (Settings → General → Releases). Every published
   release reports `immutable: true`, and
   `gh api repos/sovrium/sovrium/immutable-releases` says whether the setting is
   still on. It locks the assets and the tag of a published release; its title,
   its notes and its "latest" mark stay editable. This is why a red desktop lane
   keeps the release a draft.
6. **Variable `RELEASE_WITHOUT_FAILED_DESKTOP`** of the `release` environment:
   normally absent. Setting it takes `admin` access to the repository. See "What a
   failed desktop lane does to the release".

##### Rulesets

| Ruleset        | Target    | Holds                                                                                                                                     | Let through                            |
| -------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| main: review   | `main`    | a pull request, one approval, a review from a code owner, stale approvals dismissed; required checks `Ready Issue` and `Protected Paths`  | the repository administrators, the App |
| main: checks   | `main`    | required checks `CI Result`, `Secret Scan` and `Public Content`, without "require branches to be up to date"; no forced push, no deletion | the App only                           |
| tags: creation | tags `v*` | nobody creates one                                                                                                                        | the repository administrators, the App |
| tags: frozen   | tags `v*` | no update, no deletion, no forced push                                                                                                    | nobody                                 |

Code owners are in `.github/CODEOWNERS`. GitHub skips a line whose owner it does not know and says nothing on the pull
request: `gh api repos/sovrium/sovrium/codeowners/errors` must print an empty list.

**What one release now costs in approvals.** An approval covers every job waiting
on the environment at that moment, and these reach it at different times:
`build-desktop` (its four lanes at once), `sign-release`, `publish-release`,
then `update-homebrew` + `update-scoop` together — four approvals per release,
after the one of `release-cut` that let it be cut.
A job left waiting is not a failure; it times out after GitHub's 30-day
deployment window.

Every third-party action is pinned to a commit SHA with its tag as a comment, and
the `Workflow Pins` drift check fails on a tag pin or on any top-level `write` —
see `docs/infrastructure/cicd/workflows.md` § "Updating pinned actions".

**No `NPM_TOKEN` secret exists or is needed**, because nothing is published to npm at all. The last publish target was `@sovrium/types`; that package is retired and has been deleted from the tree — TypeScript config types ship inside the binary and are written out by `sovrium types`. The existing npm versions stay published (unpublishing breaks every lockfile naming them); deprecating them is a manual step, never CI.

#### Why the Windows binary is built on `windows-latest`

It was cross-compiled on `ubuntu-latest` until 2026-09-22. Bun's executable metadata flags — `--windows-title`, `--windows-publisher`, `--windows-version`, `--windows-description`, `--windows-copyright`, `--windows-icon` — set PE version resources through Windows APIs, and [Bun's own documentation](https://bun.com/docs/bundler/executables) says: _"Except for `hideConsole`, you do not have access to these flags when cross-compiling because they depend on Windows APIs."_

A cross-compiled `sovrium.exe` therefore carries Bun's file properties and no version at all. That was cosmetic while the binary was something a developer downloaded deliberately; it stopped being cosmetic the moment the same file became the **sidecar inside a signed desktop installer**, where an unnamed, unversioned executable is what a user is shown when SmartScreen asks them to approve it.

`windowsResourceFlags` in `scripts/build/build-binary.ts` applies the flags only when the build is RUNNING on Windows, so a cross-compile still succeeds and simply omits them. Moving the job is what makes them take effect. `--windows-icon` is deliberately not among them: the only `.ico` in the tree belongs to the desktop shell, and the engine reaching into `desktop/` for an asset would couple two trees [ADR-036](../../architecture/decisions/036-desktop-app-local-development-environment.md) keeps apart.

## The Desktop Installers

Four installers, built by the `build-desktop` job around the engine binaries the three `build-binary-*` jobs produced in the same run. The engines arrive as **workflow artifacts**, never as release downloads: the release is a draft at that point and GitHub serves 404 on draft assets to unauthenticated clients — the same trap that already forces `update-homebrew` to wait for `publish-release`.

| Lane        | Runner           | Bundles        | Versioned asset                     | Version-less asset              |
| ----------- | ---------------- | -------------- | ----------------------------------- | ------------------------------- |
| macOS arm64 | `macos-15`       | `app,dmg`      | `Sovrium-<v>-mac-arm64.dmg`         | `Sovrium-mac-arm64.dmg`         |
| macOS x64   | `macos-15-intel` | `app,dmg`      | `Sovrium-<v>-mac-x64.dmg`           | `Sovrium-mac-x64.dmg`           |
| Windows x64 | `windows-latest` | `nsis`         | `Sovrium-<v>-windows-x64-setup.exe` | `Sovrium-windows-x64-setup.exe` |
| Linux x64   | `ubuntu-22.04`   | `appimage,deb` | `Sovrium-<v>-linux-x64.AppImage`    | `Sovrium-linux-x64.AppImage`    |
|             |                  |                | `sovrium-<v>-linux-amd64.deb`       | `sovrium-linux-amd64.deb`       |

**A busy disk image is waited for.** Tauri's `bundle_dmg.sh` mounts the image it fills, then asks `hdiutil detach` three times within about six seconds. When another process of the runner still holds the volume, the call exits 16 (`Resource busy`) and the whole build fails. Both macOS lanes, here and in `desktop-build.yml`, put `scripts/release/patient-hdiutil.sh` on the PATH as `hdiutil`: that one failure is asked again for about two minutes, and every other command and exit code passes through. The app is not compiled, signed or notarized again. Do not replace it by a second `tauri bundle`: that command always rebuilds the `.app`, so it signs and notarizes it again. A detach that needed more than one try is written on the run's summary page.

**Both names, always.** The versioned one is immutable and is what `latest.json` and the checksums reference. The version-less one is what the `sovrium.com/download/...` redirects point at, so it has to keep working across releases without anybody editing the page.

`ubuntu-22.04` rather than `latest` is not incidental: an AppImage links against the glibc of the machine that built it, so building on a newer runner ships an installer that refuses to start on every older distribution.

**`macos-15-intel` rather than `macos-15` for the x64 lane is not incidental either**, and the reason is the sidecar rather than the shell. `macos-15` is Apple Silicon, so an x86_64 bundle runs there under Rosetta 2 — which emulates SSE4.2 but not AVX, and Bun's darwin-x64 build uses AVX unconditionally. On v0.28.0 the Tauri shell started fine under Rosetta and the engine aborted the instant `sovrium init` ran it, with `CPU lacks AVX support` and an illegal-instruction panic. Intel is the only machine on which that lane's own artefact can execute. It is a standard GitHub-hosted runner, so on this public repository it costs nothing.

### The distribution jobs, and their manual companions

Four jobs run after `publish-release`: `update-homebrew`, `update-scoop`, `verify-install-scripts`, `verify-updater-manifest` (`publish-templates` and `verify-mirrors` retired with the template repositories in 0.48.1, ADR-038 A3). Each now carries an explicit `if: ${{ !cancelled() && <its direct need>.result == 'success' }}`, and that is a fix rather than decoration. A job with **no** `if:` defaults to `success()` evaluated over its whole ancestor chain — _"If a run contains a series of jobs that need each other, a failure or skip applies to all jobs in the dependency chain from the point of failure or skip onwards"_ — and `publish-release` needs `build-desktop`. On v0.28.0, three red desktop lanes reached past a perfectly successful `publish-release` and skipped all of them, leaving `brew install sovrium` at 0.25.0 while the release said 0.28.0. They were grey rather than red, so the run's own summary said nothing. `!cancelled()` replaced the first fix's `always()` for 0.29.0: both break the failure propagation, but `always()` also fires on a cancelled run, so cancelling a release after the un-draft would still have pushed the taps. `publish-release` itself is gated on the three CLI binary lanes having SUCCEEDED and refuses a red desktop lane unless the override names the tag ("What a failed desktop lane does to the release"), so "publish-release succeeded" means "the engines shipped". After an override the run stays red because of that lane, and distribution still runs. `build-docker` needs only `release` and builds its own Linux binaries, so no desktop lane is among its ancestors.

Each has a manually-triggered companion for the case where it fails for its own reason — an expired token, a GitHub outage, or a release cut before the fix above:

| Job                                | Companion                                            |
| ---------------------------------- | ---------------------------------------------------- |
| `update-homebrew` / `update-scoop` | `.github/workflows/update-taps-manual.yml`           |
| `smoke-windows-install`            | `.github/workflows/smoke-windows-install-manual.yml` |

Nothing on sovrium.com is deployed from here: the website is maintained separately and pins an engine version.

```bash
gh workflow run update-taps-manual.yml --ref v0.28.0 -f version=0.28.0 -f dry_run=true
gh workflow run update-taps-manual.yml --ref v0.28.0 -f version=0.28.0 -f target=homebrew
```

`--ref` is the release's **tag**, never `main`: the job runs in the `release` environment, whose
deployment rule admits `v*` tags only, so a run dispatched on `main` is refused before its first
step. The tag must carry the workflow (every tag from v0.48.1 on does).

`update-taps-manual.yml` is the newer of the two and closes the one gap: templates had a manual path, the tap and the bucket did not. It checks out the **tag's** tree — so the generator that runs is the one that shipped with the release it describes — refuses a release still in draft (both generators fetch `.sha256` assets unauthenticated, and GitHub 404s draft assets), and is idempotent.

> **A manual workflow can be dispatched only once its file is on `main`.**

> **Point these at the LATEST published release.** They compare no versions; they write whatever they are given. An older one points the formula and the manifest at it and **downgrades every install that updates through them**. There is deliberately no guard: a version comparison that has to decide what "latest" means during a release is one more thing to get wrong. The safety is that this is a hand-typed action of the maintainer.

### The unsigned build — `.github/workflows/desktop-build.yml`

Same matrix, same step order, no secrets, nothing uploaded to a release. It runs on `workflow_dispatch` and on any pull request touching `desktop/**`, `scripts/build/stage-desktop-sidecar.ts`, `scripts/build/smoke-desktop-app.ts`, `scripts/build/smoke-binary-start.ts` or the workflow itself. It runs the start check of the command-line binary on all four systems. A green run there is meant to predict a green `build-desktop`; a divergence between the two is how a release discovers a Windows-only failure at the worst possible moment.

A second job, `macos-engines`, builds both macOS engines one after the other on one `macos-15` machine, with the commands, the order and the 45-minute limit of `build-binary-macos`, then runs the start check on the arm64 one. The four lanes build one engine per machine, so they cannot show that both builds fit in that machine's 7 GB of memory and in that job's time. It first runs `scripts/build/build-types.ts` alone under `/usr/bin/time -l`: the log gives the duration and the peak memory of that step, and the reading never fails the job.

### The smoke test — `scripts/build/smoke-desktop-app.ts`

Every lane runs the artefact it just built. `desktop:check` compiles the crate and `cargo test` exercises its pure logic; neither runs the thing a user downloads, and the two most expensive defects exist only there:

- the sidecar is not where `current_exe()`-relative resolution looks for it;
- the sidecar is there but cannot execute — on macOS an unsigned nested Mach-O, or one whose signature does not match it, is killed by the kernel at launch with no message (a missing `allow-jit` is not this case: the engine starts with its JIT off, ADR-036 A3).

Both present identically: **the app opens and does nothing**.

`SOVRIUM_DESKTOP_SMOKE=1` turns the shell into a one-shot (`desktop/src-tauri/src/smoke.rs`): scaffold a `hello-world` project with the bundled engine, start it, wait for `Serving`, write `smoke-report.json`, then **hold** until a `quit` sentinel file appears. The hold is the load-bearing part — while the shell waits, the script reads the engine's own lock file and makes its own HTTP request on **both** loopback families (the engine binds `[::1]` on macOS), so the shell is not marking its own homework. Stopping is a file rather than a signal because Windows has no SIGTERM.

Per OS, what is actually launched:

| OS      | Executable                                                                | Why                                                                                                                                                                                                                                          |
| ------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OS      | Executable                                                                | Why                                                                                                                                                                                                                                          |
| ------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------                                                                                                                          |
| macOS   | `Sovrium.app/Contents/MacOS/<CFBundleExecutable>`                         | The bundle, so sidecar placement and entitlements are both real. The name is READ from `Info.plist`, never guessed: it is `sovrium-desktop`, and on a case-insensitive filesystem `MacOS/Sovrium` silently resolves to the sidecar beside it |
| Windows | The NSIS installer is run with `/S`, then the installed exe               | Also exercises the installer; per-user, so no administrator                                                                                                                                                                                  |
| Linux   | `squashfs-root/AppRun`, after `--appimage-extract`, under `xvfb-run`      | `ubuntu-22.04` runners have no FUSE 2. **AppRun, not the binary beside the sidecar** — see below                                                                                                                                             |

**The Linux row is a correction, not a detail.** Until v0.28.0 the step launched `squashfs-root/usr/bin/sovrium-desktop` directly and died with `Failed to spawn child process "././/lib/…/WebKitNetworkProcess"`. WebKitGTK hard-codes the absolute location of its helper processes into `libwebkit2gtk`, so AppImage builders binary-patch the string in place — `/usr` becomes `././`, four bytes for four — and the result only resolves because AppImageKit's `AppRun` does `chdir("$APPDIR/usr")` before exec. AppRun also sets `LD_LIBRARY_PATH`, `PATH` and `XDG_DATA_DIRS`, and the linuxdeploy wrapper around it sources `apprun-hooks/`, where the GTK plugin's GSettings, GIO and typelib paths live. An extracted AppImage is a payload its AppRun sets up, not a directory of runnable binaries, so launching anything else tests something no user ever runs.

**The AppImage is built with Ubuntu's `patchelf`, not linuxdeploy's.** linuxdeploy sets an rpath on every executable of the AppImage, the engine included. The `patchelf` 0.19.1 it carries rewrites an engine built by Bun 1.5 into a file the loader cannot load, and linuxdeploy then stops when it runs `ldd` on it, which is how 0.51.0 shipped no Linux app. The two desktop workflows set `PATCHELF=/usr/bin/patchelf` (0.14.3 on `ubuntu-22.04`), linuxdeploy's own override. Before moving the lane to another Ubuntu, check that its `patchelf` leaves an engine that starts. The same step sets `TAURI_CLI_VERBOSITY=1` on Linux, because at the default level the bundler drops everything linuxdeploy prints.

A live engine still holding the port after exit is a hard failure. A surviving lock file is reported loudly but does not gate — the shutdown path differs per OS (SIGTERM on Unix, stdin-close on Windows).

**Every redirected location the harness points at is created before launch**, and that is load-bearing on Windows specifically. `smokeEnv` redirects `HOME`, `USERPROFILE`, the XDG dirs, `APPDATA` and `LOCALAPPDATA` into the run directory so the test cannot write into a real settings store. On Unix that is free — `dirs` reads `$HOME` and returns it unverified. On Windows `tauri-plugin-log`'s default target resolves through `SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, NULL)`, which reads the Win32 known folder rather than `%LOCALAPPDATA%`, is `%USERPROFILE%`-relative, and **verifies that the folder exists** unless `KF_FLAG_DONT_VERIFY` is passed — which `dirs` does not. On v0.28.0 `home` existed, `home/AppData/Local` did not, and the whole shell died at launch with `PluginInitialization("log", "unknown path")`. `smokeDirs` now derives the directory list from the environment map itself, so a new redirected variable brings its directory with it.

### Signing: a missing secret degrades the lane, it does not fail it

A lane without its signing secrets still produces a real, installable, smoke-tested bundle; the operating system warns about it when it is opened.

`secrets` is **not available in a job-level or step-level `if`**. Presence is therefore detected in a step that reads the secret through `env` and writes a plain output (`steps.secrets.outputs.{apple,azure}` in `build-desktop`, `steps.updater.outputs.updater` in `sign-release`); every gated step keys off that output. This is the documented workaround, not a preference.

All of these are secrets of the **`release` environment**, never repository secrets (see "GitHub settings this workflow assumes").

| Secret                               | Used by                                              | When absent                                         |
| ------------------------------------ | ---------------------------------------------------- | --------------------------------------------------- |
| `APPLE_CERTIFICATE`                  | base64 `.p12`, imported into a throwaway keychain    | macOS lanes sign **ad-hoc** (`-`); no notarization  |
| `APPLE_CERTIFICATE_PASSWORD`         | the `.p12` password                                  | ditto                                               |
| `APPLE_SIGNING_IDENTITY`             | `codesign --sign` and `tauri build`                  | falls back to `-`                                   |
| `APPLE_API_ISSUER`                   | notarization (App Store Connect API issuer UUID)     | `tauri build` skips notarization                    |
| `APPLE_API_KEY`                      | notarization (the key **ID**, e.g. `2X9R4HXF34`)     | ditto                                               |
| `APPLE_API_KEY_P8`                   | base64 of the `AuthKey_*.p8`, written to a temp file | ditto                                               |
| `AZURE_CLIENT_ID`                    | Azure Artifact Signing, app registration             | Windows lane is **unsigned**                        |
| `AZURE_CLIENT_SECRET`                | ditto                                                | ditto                                               |
| `AZURE_TENANT_ID`                    | ditto                                                | ditto                                               |
| `AZURE_SIGNING_ENDPOINT`             | e.g. `https://weu.codesigning.azure.net`             | ditto                                               |
| `AZURE_SIGNING_ACCOUNT`              | the signing account name                             | ditto                                               |
| `AZURE_SIGNING_PROFILE`              | the certificate profile name                         | ditto                                               |
| `TAURI_SIGNING_PRIVATE_KEY`          | the Ed25519 updater key — `sign-release` ONLY        | **`sign-release` fails, the release stays a draft** |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | its password — `sign-release` ONLY                   | ditto                                               |

> The last three `AZURE_*` rows are not secret. They are stored as secrets anyway so the maintainer has **one** checklist rather than a split between secrets and repository variables.

> `APPLE_API_KEY_PATH` appears in Tauri's documentation as an environment variable, not as a secret: a path is not a credential. The workflow writes `APPLE_API_KEY_P8` to `$RUNNER_TEMP/AuthKey.p8`, exports `APPLE_API_KEY_PATH` pointing at it, and deletes it after the build.

**The sidecar is signed on its own, before the bundle, on both platforms.** On macOS that signature is the one that ships: the engine reaches the bundle as a plain file (`desktop/tauri-cli.ts`), so Tauri does not re-sign it, and the step keeps `--options runtime --timestamp` with `desktop/src-tauri/entitlements.plist` — JavaScriptCore is a JIT, and without `allow-jit` the hardened runtime turns it off, so the engine runs about seven times slower (ADR-036 A3). The shell is signed by Tauri with `shell.entitlements.plist`, which holds no key. On Windows, Tauri's `signCommand` covers the executables it produces, and the engine is a file it copies rather than builds.

After a signed macOS build the lane asserts rather than assumes: `codesign --verify --deep --strict`, each Mach-O's entitlements (`codesign -d --entitlements :-`: the shell carries neither `disable-library-validation` nor `allow-dyld-environment-variables`, the engine carries exactly `allow-jit` and nothing else, since the four other keys Bun lists were dropped on 2026-10-30, ADR-036 A3), `spctl -a -vv`, and `xcrun stapler validate` on both the `.app` and the `.dmg`. The unsigned desktop build makes the same entitlement assertions in its macOS smoke test, and `desktop/tauri-cli.ts` refuses a signed build whose staged engine carries anything but `allow-jit`, so a signature made from an older copy of the plist cannot bring a dropped key back.

**`bundle.createUpdaterArtifacts` is deliberately NOT in the committed `tauri.conf.json`.** With it on and no signing key, `tauri build` fails outright — which would break the PR workflow and every local build. The release lanes add it through a `--config` overlay, always, and satisfy it with a throwaway key generated in the build step; the real key signs the payloads afterwards in `sign-release`. The Windows `signCommand` rides in the same overlay, which is also how the Azure endpoint/account/profile stay out of the repository.

### The updater manifest

`assemble-updater-manifest` is **one job after the matrix**, not a step inside it, and that is its whole reason for existing separately: four lanes appending to one `latest.json` is a read-modify-write race with no lock, and the loser's platform silently stops receiving updates. The signatures arrive from `sign-release` as one workflow artifact and one process writes one file. It holds no key, and runs only when `sign-release` reports it signed at least one payload.

It runs while the release is still a **draft**, because a published GitHub release rejects new assets — and an updater manifest that cannot be uploaded after the fact is an updater that never starts.

```json
{
  "version": "0.26.0",
  "notes": "https://github.com/sovrium/sovrium/releases/tag/v0.26.0",
  "pub_date": "2026-09-22T10:30:00Z",
  "platforms": {
    "darwin-aarch64": {
      "signature": "<contents of the .sig file>",
      "url": "…/Sovrium-0.26.0-mac-arm64.app.tar.gz"
    },
    "darwin-x86_64": { "signature": "…", "url": "…/Sovrium-0.26.0-mac-x64.app.tar.gz" },
    "windows-x86_64": { "signature": "…", "url": "…/Sovrium-0.26.0-windows-x64-setup.exe" },
    "linux-x86_64": { "signature": "…", "url": "…/Sovrium-0.26.0-linux-x64.AppImage" },
    "linux-x86_64-deb": { "signature": "…", "url": "…/sovrium-0.26.0-linux-amd64.deb" }
  }
}
```

Note that the macOS updater artefact is the **`.app.tar.gz`**, not the `.dmg` — the Tauri updater replaces the app bundle, it does not re-run an installer. On Windows and Linux the updater artefact and the download asset are the same file.

**Linux has two entries because it has two installed forms.** The updater looks for `{os}-{arch}-{installer}`, then for `{os}-{arch}`, and the installer name is stamped into the binary when it is bundled. A copy installed from the `.deb` therefore takes `linux-x86_64-deb` and an AppImage falls through to `linux-x86_64`. The `.deb` copy installs with `dpkg -i`, run through `pkexec`, so the person types an administrator password. Up to 0.50.0 the manifest had no `.deb` entry: that copy was handed the AppImage, which its installer refuses, so every update failed. The lookup lives in the installed app, so a `.deb` copy already installed finds the new entry without being reinstalled. `dpkg -i` does not fetch packages: a release that adds a dependency to the `.deb` must say so in its notes, because its update fails on a machine without it.

**Every platform, unless a desktop lane is red.** A platform missing from the manifest finds no update, and nothing on the release page says so. When every lane succeeded, a missing signature is therefore a fault, and the job fails rather than writing a partial file. After a red lane it writes the platforms that built and prints `LEFT OUT` for the others; `publish-release` then decides whether that manifest may ship ("What a failed desktop lane does to the release").

**Four steps hold the same list of payloads**: the staging in `build-desktop`, the list `sign-release` signs, the table in `assemble-updater-manifest`, and `latest.json` in `publish-release`'s required assets. `scripts/release/release-workflow-updater.test.ts` takes those scripts from `release.yml` and runs them under bash against stubs, so a payload added to one and forgotten in another fails the unit suite instead of a release.

**`verify-updater-manifest` checks the address, after publication.** Every installed app reads `https://sovrium.com/desktop/latest.json`, which the website redirects to GitHub's latest release. The job downloads the release's own `latest.json` and compares it with what that address serves, byte for byte, ten times over about five minutes, because GitHub may take a moment to serve a release it just published as its latest. It compares an incomplete manifest the same way, and is skipped only when the release has none.

A red there means **the release is public and good, but installed apps cannot find it**. Nothing on the release needs a change, and it must not be republished. The log's `last seen` says which half is broken:

| Last seen                    | Cause                                                         | Repair                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| an older version             | the release is not GitHub's latest, or the redirect is pinned | `gh release view --repo sovrium/sovrium` names the latest; mark this release as latest, or fix the redirect on the website |
| nothing (the request failed) | the website is down, or lost the redirect                     | none here: the website is maintained separately                                                                            |
| a newer version              | the job was re-run after a later release                      | none: read the later release's run                                                                                         |

Then re-run the job alone; it only asserts.

### Updater key custody — the maintainer's, and nobody else's

`plugins.updater.pubkey` in `desktop/src-tauri/tauri.conf.json` holds the public half of the maintainer's key (minisign key id `60A9BA5B6D43BDD9`, generated with `bun run --cwd desktop tauri signer generate`); the private half is `TAURI_SIGNING_PRIVATE_KEY`. **No CI job and no agent generates that key**, because [ADR-036 D8](../../architecture/decisions/036-desktop-app-local-development-environment.md) makes custody the decision: the private half lives in CI secrets _and_ an offline copy the maintainer holds, and **a lost key ends updates for every installed copy** — there is no recovery, no revocation, and no way to re-sign an installed base.

**The two halves move together, and the order matters.** The overlay turns `createUpdaterArtifacts` on the moment `TAURI_SIGNING_PRIVATE_KEY` is set, and `tauri build` then refuses a `pubkey` that is not a base64-encoded minisign public key — including the empty string the repository shipped with until 0.31.1 ("failed to decode pubkey: Missing comment in public key"). That is exactly how 0.31.0 published without installers: the secret was added, the public half was not, every desktop lane failed, and the published release could not take the rerun's assets (HTTP 422). `cargo test` now pins the field's shape (`the_updater_pubkey_is_a_minisign_public_key`, `desktop/src-tauri/src/updater_tests.rs`), so an empty or malformed key fails the PR workflow instead of the cut.

The key is read at **verification** time: an installed copy accepts only an update whose `.sig` was produced by the matching private key. Versions published while the field was empty (up to 0.31.0) carry no key at all, so they cannot verify any update — their users re-download once, and every version from 0.31.1 on updates in place.

### What a failed desktop lane does to the release

**It blocks the release.** When `build-desktop` ends as anything but a success, `publish-release` fails and the release stays a draft: no Homebrew, no Scoop, no `sovrium update`, no installer. The reason is that a published release here cannot be repaired. **Release immutability** is switched on in the GitHub repository's settings, and GitHub then refuses to add, replace or delete an asset of a published release (HTTP 422), for good. Up to 0.51.0 a red lane published anyway. 0.34.1 did, without a Windows installer and without `latest.json`; while it was GitHub's latest release, the address every installed app reads had no manifest to lead to, on any platform.

| Case                                   | What publishes                                                | `latest.json`                             | `verify-updater-manifest` | What a person does                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------- | ----------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Every lane green                       | everything                                                    | all five entries, required                | runs                      | nothing                                                                                                                |
| A red lane, no override                | nothing: the draft stays                                      | written on the draft, for the green lanes | skipped                   | repair the cause and run `gh run rerun <run> --repo sovrium/sovrium --failed`; use the override only if it cannot wait |
| A red lane, override, some lanes green | the engine and the installers of the green lanes, each signed | the green platforms only, required        | runs, on that manifest    | tell the users of the missing platform; cut the release that brings it back                                            |
| Every lane red, override               | the engine alone                                              | none                                      | skipped                   | the same for every desktop user: **no installed app finds an update until the next release with a manifest**           |

On a platform left out, the installed app's check fails until a release carries that platform again, and the version-less download links for it answer 404: they point at GitHub's latest release, not at the previous version's file.

**A red lane is a re-run first.** `--failed` runs the failed lanes again and everything after them, and keeps what the green ones produced. The artifacts the jobs exchange are kept for one day; after that, re-run the whole run, but first delete the draft and keep its tag (`gh release delete <tag> --repo sovrium/sovrium --yes`, without `--cleanup-tag`). The `release` job runs `gh release create --draft` again without looking for an existing draft, and `gh` does not look for one either, so a second draft of the same tag is to be expected (read from the workflow and from the source of `gh`, not tested). The re-run also applies when the desktop lanes are green and `latest.json` is missing, because `assemble-updater-manifest` was red or `TAURI_SIGNING_PRIVATE_KEY` was absent: the release stays a draft, and the override does not apply.

**The override: `RELEASE_WITHOUT_FAILED_DESKTOP`.** It is for an engine fix that cannot wait while a platform is truly broken, and it is the maintainer's decision. It is a **variable of the `release` environment** whose value must be the exact tag. A tag-triggered run takes no input, and a re-run is the only way to act on it, so the switch has to live outside the run. `true` does nothing, and a value left behind names an older tag, so it never applies to the next release.

```bash
# 1. Name the one release it applies to.
gh variable set RELEASE_WITHOUT_FAILED_DESKTOP --repo sovrium/sovrium --env release --body v0.51.0

# 2. Re-run the publication alone. Nothing is rebuilt: the green lanes are already signed.
JOB=$(gh run view <run> --repo sovrium/sovrium --json jobs \
  --jq '.jobs[] | select(.name == "Publish GitHub Release") | .databaseId')
gh run rerun --repo sovrium/sovrium --job "${JOB}"

# 3. Approve the `release` environment, as for any publication. Then remove the variable.
gh variable delete RELEASE_WITHOUT_FAILED_DESKTOP --repo sovrium/sovrium --env release
```

The run summary then names the tag, the value of the override, who ran it and each installer that is missing. If the job stops on `MISSING: <installer>.sig`, that installer comes from a lane that failed after uploading it: delete it from the draft (`gh release delete-asset <tag> <installer>`), then re-run the job.

### Signing set-up

What each signature needs. The per-release runbook, what to read in each lane's Actions log, is its own document: [`desktop-release-checklist.md`](./desktop-release-checklist.md).

1. **macOS**: an Apple Developer Program membership (organization), its **Developer ID Application** certificate and an App Store Connect **API key** (`.p8`, plus its key ID and issuer UUID).
2. **Windows**: an Azure subscription with Artifact Signing and a validated organization identity, or an OV certificate from a cloud-HSM CA.
3. **Updates**: the key pair `tauri signer generate` makes. The private key **and its password** are the two `TAURI_SIGNING_*` release secrets; the public half is in `plugins.updater.pubkey`. Never regenerate it: a new key ends updates for every installed copy.
4. Every secret in the table above is a secret of the **`release` environment** (Settings → Environments → `release`), never a repository secret, with the rest of "GitHub settings this workflow assumes".
5. `.github/workflows/desktop-build.yml`, run by `workflow_dispatch`, proves the four lanes and the two macOS engines on one machine before a release is cut.

## References

- GitHub artifact attestations: https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations
- Conventional Commits: https://www.conventionalcommits.org/
