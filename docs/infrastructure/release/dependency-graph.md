# The Dependency Graph

> **Audience**: whoever reads the GitHub Security tab at a release and finds a Dependabot
> alert that should have closed. **Producer**: the `submit-dependency-snapshot` job of
> `.github/workflows/release.yml`, which runs `scripts/build/build-dependency-snapshot.ts`.
> **Consumer**: GitHub's dependency graph for `sovrium/sovrium`, and the Dependabot alerts
> computed from it.

## The rule

Dependabot alerts are computed from the **dependency graph**, never from the
files directly. An alert closes on its own only when the graph stops listing the vulnerable
version. So "the tree is patched" and "the alert is closed" are two different facts, and the
graph is the link between them.

Since 0.45.0 every release submits a snapshot of the graph built from the lockfiles, and a
submitted manifest outranks GitHub's static analysis of the same path. GitHub's own wording
(Dependency graph data, precedence, highest first): user submissions, then Dependabot graph
jobs, then automatic submissions, then static analysis, and "only one instance of each manifest
file" is shown.

| Manifest path submitted        | Read from                      | Ecosystem |
| ------------------------------ | ------------------------------ | --------- |
| `package.json`                 | `bun.lock`                     | npm       |
| `desktop/package.json`         | `desktop/bun.lock`             | npm       |
| `desktop/src-tauri/Cargo.lock` | `desktop/src-tauri/Cargo.lock` | cargo     |

The list is `SNAPSHOT_SOURCES` in the script. Every entry fails closed: a missing lockfile, an
unknown `bun.lock` `lockfileVersion`, or a direct dependency the lockfile does not resolve exits
1, because a snapshot that silently skipped a manifest would leave the stale static entry in
charge. Versions are exact and transitive dependencies are included; static analysis gave
neither for npm, since it does not read `bun.lock` and only knows the ranges in `package.json`.

Not submitted: `desktop/src-tauri/Cargo.toml` (its crates are all in `Cargo.lock`) and the
`.github/workflows/*.yml` manifests (SHA-pinned actions raise no alerts). Those stay on static
analysis.

## What went wrong before (0.40.0 to 0.44.0)

Six vite alerts (#10 to #15, one high) stayed open on `desktop/package.json` with
`version_requirement: 8.3.2` after the tree pinned vite 8.3.5 (patched in 8.3.3). The repository's
`desktop/package.json` and `desktop/bun.lock` both said 8.3.5 and no file mentioned 8.3.2.

The cause was a **frozen static graph**, not a stale alert and not a submitted snapshot:

- Every npm entry in the SBOM (`gh api repos/sovrium/sovrium/dependency-graph/sbom`) matched
  the manifests of the **v0.39.1** commit exactly, ranges included (`react ^19.3.0`,
  `effect 4.0.4`, `better-auth 1.7.7`, `@aws-sdk/client-s3 ^3.1150.0`). The only differences
  were an `npm:` alias that GitHub resolves to its target name.
- The cargo entries were frozen too (`tauri 2.12.1` while `Cargo.lock` said `2.12.5`), so it was
  not one manifest failing to parse.
- The GraphQL manifest list (`dependencyGraphManifests`) still listed
  a workflow deleted in v0.44.0, and did not list `.github/workflows/issue-triage.yml`, added
  in v0.41.0.
- The pushes for v0.40.0, v0.41.0, v0.42.0, v0.43.0, v0.43.1 and v0.44.0 were all
  ordinary fast-forward commits on `main`, pushed atomically with their tag by the same account
  as every earlier release. The
  set of manifest files was identical from v0.39.1 to v0.44.0, none was near the 10 MB limit,
  and the v0.43.1 push changed only 12 paths. Nothing in the push shape or the tree explains
  the freeze: GitHub stopped re-parsing on its side, and nothing in this repository can make
  static analysis resume.
- No snapshot had ever been submitted: no workflow in the history called the submission API,
  and the stale entries carried `package.json` ranges, which a submission would have resolved.

A submission does not wait on GitHub's static parser, so it fixes the frozen case and the
missing `bun.lock` support at once.

## Diagnosing a stale graph in minutes

Compare three reads. They should agree; the first that disagrees names the layer at fault.

```bash
# 1. What the alert was raised against
gh api 'repos/sovrium/sovrium/dependabot/alerts/<n>' \
  --jq '.dependency | {manifest_path, version_requirement}'

# 2. What the repository actually ships
gh api repos/sovrium/sovrium/contents/desktop/package.json --jq .content | base64 -d

# 3. What the graph holds (regenerated on request, so its timestamp says nothing)
gh api repos/sovrium/sovrium/dependency-graph/sbom \
  --jq '.sbom.packages[] | select(.name=="vite") | .versionInfo'
```

- **2 is patched, 3 is not**: the graph is stale. Check the latest Release run's
  `Submit dependency snapshot` job; it prints `Snapshot <id>: <result> (<message>)`. A red job
  or a missing run means nothing replaced the stale entry.
- **To date a frozen graph**: diff the SBOM's npm `name`/`versionInfo` pairs against each
  release's `package.json` (`contents/package.json?ref=<sha>`); the release whose
  manifests match is the last one GitHub parsed. The GraphQL `dependencyGraphManifests` list is
  a second witness: a manifest deleted or added since then is listed or missing.
- **2 and 3 agree and are patched, 1 is still open**: the graph is right and the alert has not
  been re-evaluated yet; it closes on the next graph build. Never dismiss it to get there.

## How the release proves it worked

After the release run's `Submit dependency snapshot` job is green:

- the SBOM read above prints the vite version `desktop/bun.lock` resolves (8.3.5 at 0.45.0);
- `gh api 'repos/sovrium/sovrium/dependabot/alerts?state=open'` no longer lists the alerts whose
  patched version the tree now carries, closed by GitHub and not dismissed (their `state` is
  `fixed`, `fixed_at` set, `dismissed_at` null).

## Standing constraints

- **It must run on every release.** A submitted snapshot outranks static analysis, so a
  submission that stops going out goes stale in its turn, silently. The single correlator
  (`SNAPSHOT_CORRELATOR`) means each run replaces the previous snapshot rather than adding one.
- **It never blocks the release.** No job `needs` it; a red submission leaves the graph as it
  was and turns the run red.
- **The token needs `contents: write`**, scoped to this one job, like every other write scope in
  `release.yml` (`Workflow Pins` refuses one at the top level).
- **Adding a manifest** (a new `package.json`, a second Rust crate) means adding a
  row to `SNAPSHOT_SOURCES`; otherwise that manifest is left to static analysis.
