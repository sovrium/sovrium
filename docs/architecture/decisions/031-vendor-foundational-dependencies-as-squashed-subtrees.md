# ADR 031: Vendor Foundational Dependencies as Squashed Subtrees for Coding Agents

> **Amended 2026-12-22 by [Amendment 2](#amendment-2--a-reading-copy-fetched-at-the-pins-not-committed-2026-12-22).**
> The sources are no longer committed: `bun run vendor:fetch` brings them, at the versions installed,
> into a gitignored `vendor/`. Why agents read upstream source, and which dependencies qualify, are
> unchanged; every `git subtree` step, size and CI cost below describes the committed copies.

**Status**: Accepted. How the source is brought is Amendment 2's.
**Date**: 2026-09-03
**Decision Makers**: Founder + Architecture Review
**Related**: [Effect 4 Migration (ADR-026)](./026-effect-4-migration.md), [Drizzle v1 (ADR-030)](./030-drizzle-v1-migration-folders.md), [Better Auth MCP + SDK v2 (ADR-029)](./029-better-auth-mcp-and-sdk-v2.md), [dependency bump checklist](../../infrastructure/dependency-bump-checklist.md), [`effect.md`](../../infrastructure/framework/effect.md), [`better-auth.md`](../../infrastructure/framework/better-auth.md), [`drizzle.md`](../../infrastructure/database/drizzle.md), [`hono.md`](../../infrastructure/framework/hono.md)

---

## Context

Sovrium has vendored the upstream source of **Effect** and **Better Auth** under
`vendor/` since early 2026 — whole repositories, imported with
`git subtree add --squash`, pinned to the tag matching `bun.lock`, excluded from
every quality tool and from passive agent context. The practice was adopted
ad hoc and never written down, so its rule ("which dependencies, and why those")
existed only as precedent.

The founder decided to make it a rule, following the practice the Effect team
publishes in
[_Using Git Subtrees to Improve Coding Agent Output_](https://www.effect.website/blog/the-one-weird-git-trick-that-makes-coding-agents-more-effect-ive):
vendor the whole upstream repository as read-only reference, exclude it from the
editor and the toolchain, forbid the agent from importing it, and let the agent
write **pattern files** capturing project idioms. That post's core claim is
"coding agents rely on patterns and examples, not descriptions" — `node_modules`
holds compiled or flattened output, and the upstream repository carries the
tests, docs and internal comments the published tarball never ships.

This ADR states the rule, applies it to two more dependencies, and records the
counter-evidence honestly, because part of the post's argument does not survive
measurement in this repository.

### Evidence that the trees are actually read

Not a projection. Outside the two documents that own them, **31 committed
citations** of `vendor/effect` / `vendor/better-auth` exist in `docs/`, `src/`,
`scripts/` and `CLAUDE.md` — each one a place where a decision was grounded in
upstream source rather than in a description of it. Two are load-bearing:

- **[ADR-026:222](./026-effect-4-migration.md)** traces
  `Effect.provide` → `provideLayer` → `buildWithScope` →
  `CurrentMemoMap.forkOrCreate` through `vendor/effect/.../Layer.ts` and
  `internal/layer.ts`, and concludes that MemoMap inheritance flows DOWN only —
  "nesting shares and siblings do not". That is not stated in Effect's published
  docs, and the migration's layer composition depends on it.
- **`better-auth.md`** carries a paragraph, in the past tense, recording that the
  document asserted the _exact opposite_ of the truth about
  `@better-auth/oauth-provider` being vendored. An agent diagnosing a live OAuth
  registration regression was briefed on the wrong claim, read the vendored
  source anyway, and the evidence **reversed the decision rule it had been
  given**. Trusting the curated doc would have shipped the wrong fix.

The second case is the strongest argument on the table, and it is not the one the
blog post makes: the value is not only that upstream source is _richer_ than
`node_modules`, it is that upstream source is the only thing in the repository
that can **refute a curated doc**. Documentation drifts; a pinned tree cannot.

### Counter-evidence, measured

The post's premise — that `node_modules` holds only compiled, flattened output —
is **partly false for this dependency set**. Measured against the installed tree
on 2026-09-03 (`find node_modules/<pkg> -name '*.ts' ! -name '*.d.ts'`):

| Package                 | Source `.ts` in the tarball | Sourcemaps w/ `sourcesContent` | What vendoring adds                               |
| ----------------------- | --------------------------: | ------------------------------ | ------------------------------------------------- |
| `effect`                |                     **484** | yes                            | tests, docs, `migration/` — not the source itself |
| `zod`                   |                     **324** | no                             | tests and docs only                               |
| `@tanstack/react-query` |                      **19** | yes                            | tests and docs only                               |
| `drizzle-orm`           |                           0 | yes                            | browsable source, tests, `drizzle-kit`            |
| `better-auth`           |                           0 | no                             | **the source itself**                             |
| `hono`                  |                           0 | no                             | **the source itself**                             |
| `react`                 |                           0 | no                             | source + tests (but see the refusal below)        |

So the case for vendoring is **strongest exactly where the tarball ships no
source** (Hono, Better Auth) and **weakest where it ships source** (Effect, Zod).
Two things survive that inversion, and they are why the rule still holds for all
four:

1. **No tarball ships tests or upstream docs.** `effect`'s 484 source files come
   without the test suite that demonstrates how each combinator behaves, and
   without `migration/v3-to-v4.md` — a 16k-line generated rename table that
   `docs/architecture/decisions/*` parses directly out of the vendored tree and
   that exists nowhere in `node_modules`.
2. **`node_modules` is not committed, not reviewable, and not stable.** It is
   gitignored, rewritten by `bun install`, and absent from a fresh clone until
   someone installs. A vendored tree is a reviewable artifact whose line numbers
   are citable — which is what makes the 31 citations above durable rather than
   rotting on the next install.

The honest summary: the benefit is **tests, upstream docs, browsable structure
and citable stability**, not "the source is otherwise unreadable". A previous
audit of this practice concluded `node_modules` is readable by explicit path,
and that conclusion stands. It is not decisive.

### Costs, measured

Working tree, after this ADR's two additions:

| Tree                 | Tracked files | Working-tree size |
| -------------------- | ------------: | ----------------: |
| `vendor/effect`      |         3,392 |             45 MB |
| `vendor/better-auth` |         2,223 |             50 MB |
| `vendor/drizzle-orm` |         2,179 |             31 MB |
| `vendor/hono`        |           486 |            5.7 MB |
| **Total**            |     **8,280** |        **131 MB** |

That is **8,280 of 18,051 tracked files — 46% of the repository by file count**.
Compressed, `vendor/` is **42.5 MB of the ~95 MB of blobs** a depth-1 checkout
transfers, i.e. 45% of the payload. `--squash` keeps upstream _history_ out (the
alternative would add tens of thousands of commits), so this is a tree cost, not
a history cost.

CI paid that cost six times per run and got nothing for it — no workflow step
reads `vendor/`. That is now fixed; see Consequences.

## Decision

**Vendor a dependency under `vendor/<name>/` when all four hold:**

1. It is a **foundational runtime dependency** — the architecture is written in
   terms of it, and replacing it would be a rewrite rather than a swap.
2. It is **pinned exactly** (or to a range currently exact at its floor), so a
   single upstream tag identifies the vendored tree unambiguously.
3. The **whole upstream repository at the installed tag**, imported with
   `git subtree add --prefix=vendor/<name> <url> <tag> --squash`. Not a subset —
   the tests and docs are a large part of the value, and a subset would need a
   maintained include-list.
4. One tag can serve **every pin the repository provides**. A monorepo whose
   packages version independently fails this and is refused (see TanStack below).

**Re-pull only when the pin moves**, never speculatively, and **never per Effect
rc** — the standing exception recorded in
[ADR-026](./026-effect-4-migration.md) and the
[bump checklist](../../infrastructure/dependency-bump-checklist.md). Prove alignment
by the **subtree-split SHA** in the import commit and by a `git ls-tree`
blob-hash diff — never by the vendored `package.json` version field, which is a
hand-editable string, nor by a commit message, which is self-reported.

**Three conventions, from the post, all of them now mechanical or enforced:**

- **Exclusions.** `vendor/` is a directory prefix, so `tsconfig.json`,
  `eslint/base.config.ts`, `.prettierignore`, `.claudeignore`,
  `scripts/drift/check-docs-links.ts` and `scripts/dev/add-license-headers.ts` generalise
  to new trees automatically. Two did not and were fixed here:
  `tsconfig.build.json` (the one tsconfig that _replaces_ `exclude` rather than
  inheriting it) and `.vscode/settings.json` (which did not exist).
- **No imports.** `sovrium/no-vendor-import` (`eslint/vendor.config.ts`) fails
  the lint gate on any static import, re-export, dynamic `import()` or
  `require()` whose specifier is a path with a `vendor` segment. It is a custom
  rule and not a `no-restricted-imports` pattern because that key is declared
  eight times across `eslint/` and flat config is last-write-wins per key, with
  no block covering `src/presentation/**` or `scripts/**` at all.
- **Pattern files.** The post's "agent-patterns/*.md" role is filled by the
  existing `docs/infrastructure/<tool>.md` documents, each of which now carries
  a **Vendored path** line in its Overview and a **Vendored Upstream Source**
  section stating the division of authority: the curated doc is authoritative
  for _how Sovrium uses_ the library; the vendored tree is for what upstream
  actually does. That division is what the `better-auth.md` incident above
  proves is necessary — it is the escalation path when the doc is wrong.

### Per-package verdicts

| Package          | Verdict                         | Reason                                                                                                                                                                                                                                                                                             |
| ---------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effect`         | **Keep**                        | Foundational; exact rc pin; `migration/v3-to-v4.md` is machine-read by `docs/architecture/decisions/*` and ships in no tarball                                                                                                                                                                     |
| `better-auth`    | **Keep**                        | Foundational; exact pin; tarball ships **zero** source; the 1.7 upgrade turned on vendored reads repeatedly                                                                                                                                                                                        |
| `drizzle-orm`    | **Add** (this ADR)              | Foundational; `v1.0.0-rc.4` covers **both** `drizzle-orm` and `drizzle-kit` pins from one monorepo tag; ADR-030 was written by reading the apply model rather than the migration guide                                                                                                             |
| `hono`           | **Add** (this ADR)              | Foundational; `v4.13.5`; tarball ships **zero** source and no sourcemaps, so `node_modules` is genuinely opaque here                                                                                                                                                                               |
| `bun`            | **Add** (Amendment 1)           | The runtime itself — criterion 1 in its strongest form; exact pin (`packageManager: bun@1.4.0`); one tag `bun-v1.4.0` serves both the runtime pin and `bun-types`. Tarball ships types AND docs, but **no implementation and no tests**. 19,667 files / 186 MB — see Amendment 1                   |
| `@tanstack/*`    | **Optional — founder confirms** | See below                                                                                                                                                                                                                                                                                          |
| `zod`            | **Optional — founder confirms** | `v4.5.4`, 7.7 MB, one repo, one tag. Adds tests and docs only (the tarball already ships 324 source files). Cheap and coherent; the weakest _marginal_ case of the four candidates. Also the package a Zod→Effect Schema spike may remove outright, so vendoring it now could be vendoring an exit |
| `react`          | **Refuse**                      | ~1 GB repository against a 252 KB installed package. React's official documentation is excellent and its API is stable, which is precisely where "read the source" buys least. The cost/benefit is off by three orders of magnitude                                                                |
| `@base-ui/react` | **Refuse**                      | Not foundational — a headless primitive layer confined to `src/presentation/islands/`, swappable without an architecture change. Fails criterion 1                                                                                                                                                 |

**TanStack is refused on criterion 4, not on cost.** `tanstack/query` and
`tanstack/table` are separate repositories, and this repo pins
`@tanstack/react-table@9.2.4` and `@tanstack/react-query@5.100.9`. A single
`vendor/tanstack` cannot sit at two tags, so vendoring it means either two
subtrees (fine, but then it is two decisions, each judged on its own merits) or
one tree pinned to one package with a **recorded delta** for the other — a
vendored tree that is knowingly wrong for half of what it claims to cover. That
is worse than no vendored tree: the whole property being bought is "this is
exactly what is installed". If the founder wants TanStack, the answer is two
prefixes (`vendor/tanstack-query`, `vendor/tanstack-table`), never one.

## Consequences

**Positive**

- Two more foundational dependencies are citable at exact tags. Hono especially:
  its `node_modules` tree has no source and no sourcemaps, so `vendor/hono/src`
  is the only readable Hono in the repository.
- `drizzle-kit` comes along free — the generation and `up` implementations that
  ADR-030's apply-model table was derived from are now in-tree at the pin.
- An agent can no longer be _told_ to import from `vendor/` and comply: the lint
  gate rejects it, and the editor no longer offers it as an auto-import.
- CI stops paying for what it does not read. Sparse checkout excluding `vendor/`
  is applied to `lint`, `typecheck-and-unit` and `e2e` — the three jobs that run
  on every push — dropping the per-checkout blob payload from ~95 MB to ~52.5 MB
  (−42.5 MB, −45%), roughly **128 MB less per workflow run**. The saving is
  network and not merely disk because `actions/checkout` fetches with
  `--filter=blob:none` whenever `sparse-checkout` is set
  (`git-source-provider.ts:166-170`); setting `filter` explicitly would _override_
  sparse-checkout and be strictly worse.
- Verified before applying: no CI step reads `vendor/`. The three unit tests that
  name a `vendor/` path name it in a comment, and the only scripts that open one
  (`docs/architecture/decisions/*`) are one-off migration tools no workflow invokes.

**Negative, and accepted**

- **46% of tracked files are now vendored third-party code.** Every repo-wide
  `git grep`, `find`, or file-count statistic is dominated by code nobody in this
  project wrote. Tooling is excluded, but a human running an ad-hoc command is
  not, and neither is any future check that walks from the repository root.
- **`git log -p` renders across 8,280 vendored files.** `.gitattributes` with
  `vendor/** linguist-vendored -diff` would fix this and is **deliberately not in
  this ADR's change-set**. (Moot since Amendment 2: the files are no longer tracked.)
- **The CI jobs that push deliberately keep the full checkout**, the release among
  them: a partial clone must re-fetch objects it does not hold in order to
  push them. The release path is the wrong place to discover that. They pay the
  full 95 MB. (Moot since Amendment 2: no job checks out the sources.)
- **Any check that walks from the repository root now walks 8,280 vendored
  files, and one of them broke.** The `Committed Secrets` gate scans every
  git-tracked `.env*` file and went red on
  `vendor/drizzle-orm/integration-tests/.env.example`, whose upstream
  `LIBSQL_AUTH_TOKEN="ey..."` placeholder the secret heuristic reads as a JWT.
  Fixed by scoping the gate out of `vendor/` — the check's only remedy is
  "replace the value with a placeholder", and that remedy does not exist for a
  file we must not edit. The gap was latent rather than new (six Effect and
  Better Auth env templates were already in scope and merely did not trip), and
  the general lesson is the cost: **an exclusion added to the toolchain is not
  the same as an exclusion added to every check**, and each new tree is a fresh
  chance for a root-walking script to find something it cannot act on. The
  toolchain configs generalise on the `vendor/` prefix; hand-written scripts in
  `scripts/` do not, and must be audited per tree.

- **The re-pull discipline has failed before and can fail again.** At the start of
  the Effect 4 migration the snapshot was at `effect@3.22.0` while `package.json`
  declared `^3.22.1`; the blob-hash proof in the checklist would have failed on
  the day it was written. Nothing mechanically enforces alignment today — no
  drift check compares the vendored tree against `bun.lock`. Doubling the number
  of trees doubles the surface for that failure. A `Vendored Snapshot Drift`
  check belongs in `scripts/quality/check-drift.ts`; it is named here as the honest gap
  rather than claimed as done.
- **`hono` is pinned by a caret range** (`^4.13.5`), currently exact at its floor.
  A `bun update` that moves it will silently desynchronise the snapshot. The
  bump checklist now covers this; the range itself is not changed here.

**Not verified**

- The CI sparse-checkout change was linted (`actionlint`) and
  `actions/checkout` was confirmed to declare all three inputs at tag `v4`,
  but **no workflow run was dispatched for this record**. The measured saving is
  an estimate derived from blob sizes, not an observed CI timing.

## Review

**Review date**: 2027-03-03.

At review, answer: has anyone re-pulled a snapshot on a bump without being
reminded? Has the `Vendored Snapshot Drift` check been written? Has any of the
four trees been read in the review period — measurable as new citations beyond
the 31 counted here? A vendored tree nobody cites is 45% of a checkout for
nothing, and the honest response to that finding is to delete it.

---

## Amendment 1 — Bun vendored; the drift gap closed (2026-09-03)

**Status**: Adopted for `bun`. The decision rule above is unchanged; this
amendment records a fifth tree admitted under it, and answers one of the three
questions the Review section poses ahead of its date.

### `bun` satisfies all four criteria

1. **Foundational** in the strongest available sense: it is the runtime. Not a
   library the architecture is written in terms of — the thing executing it.
2. **Pinned exactly** by `packageManager: "bun@1.4.0"`, already bound to the two
   `CLAUDE.md` declarations by `scripts/drift/check-bun-version-drift.ts`.
3. **Whole repository** at `bun-v1.4.0`, `--squash`.
4. **One tag serves every pin**: the runtime version and `bun-types@1.4.0`
   (resolved through `@types/bun@^1.4.0`) come from the same tag. No repeat of
   the TanStack two-repositories problem.

### Cost, measured 2026-09-03

| Tree                 | Tracked files | Apparent size |
| -------------------- | ------------: | ------------: |
| `vendor/effect`      |         3,392 |         35 MB |
| `vendor/better-auth` |         2,223 |         45 MB |
| `vendor/drizzle-orm` |         2,179 |         25 MB |
| `vendor/hono`        |           486 |        4.0 MB |
| `vendor/bun`         |    **19,667** |    **186 MB** |
| **Total**            |    **27,947** |    **295 MB** |

Bun alone is **70% of all vendored files** and more than twice the other four
combined. Vendored code is now **27,947 of 37,723 tracked files — 74% of the
repository by file count**, up from 46%. The `git fetch --depth=1` of the tag
added a **64.6 MiB** pack; `--squash` again keeps upstream history out.

CI is unaffected: the three per-push jobs already sparse-checkout `/*` +
`!/vendor`, a directory-prefix exclusion that swallowed the new tree with no
edit. That non-cone form was chosen precisely so a new root is included by
default and a new _vendored_ tree is excluded by default — it worked.

### Two costs that were NOT free, and one defect

**Knip got 3.4× slower and cannot be configured out of it.** Measured on one
machine, same `node_modules`: 3.1 s without `vendor/bun`, 10.5–11.8 s with it.
The cause is not the `project`/`entry` globs — those are allowlist-scoped to
`src`, `eslint`, `scripts`, `specs` and never matched `vendor/`. Knip crawls the
project root for **`.gitignore` files** to build its ignore rules, and Bun's
monorepo ships **63** of them (against 26 across the other four trees, and 2 in
the entire non-vendor repository). Adding `ignore: ['vendor/**']` to
`knip.config.ts` was tried and measured: **no improvement**, because `ignore`
filters results after the crawl rather than pruning it. Accepted as-is —
+7 s on a ~4-minute gate — rather than reached for `--no-gitignore`, which would
make Knip stop honouring the repository's own ignore rules to save seconds.

**The `Committed Secrets` gate would have gone red again**, exactly as Drizzle
made it go red in the original ADR. Bun adds 19 of the now-26 tracked `.env*`
files under `vendor/`, and 12 are
`test/js/node/test/fixtures/dotenv/*.env` — fixtures for a dotenv **parser**,
i.e. files whose purpose is to hold secret-shaped strings in every malformed
arrangement a parser must survive. The `isVendoredPath` narrowing added for
Drizzle already covered them, so nothing broke; the point is that the prediction
in the original Consequences section came true on the very next tree.

**One latent defect became reachable.** `scripts/release/scrub-public-changelog.ts` ran
`git log --name-only` through an `execSync` with no `maxBuffer`, i.e. Node's
1 MiB default, wrapped in a `safeRun` that converts any throw into `''`. An empty
`--name-only` payload makes `parseChangedFiles` return an empty map, and since
`filterProductCommits` classifies **by files touched**, every commit in the range
is dropped — an empty public changelog, written at exit 0, silently. The single
squashed `vendor/bun` commit emits **1,162,616 bytes** on its own, 114 KiB past
the ceiling; measured on the real `v0.24.0..HEAD` range, the old buffer throws
ENOBUFS and the fixed one returns 1,466,465 bytes. `analyze-commits.ts` had been
hardened against this exact failure ("1237 real commits reported as none, and a
release that silently skipped itself") and its sibling was missed because no
commit had yet been big enough to reach the limit. Fixed in the same change-set.

This is the third instance of the ADR's own lesson, and it should now be read as
a rule rather than an observation: **an exclusion added to the toolchain is not
an exclusion added to every script.** The toolchain configs generalise on the
`vendor/` prefix; hand-written scripts in `scripts/` do not, and each new tree is
a fresh chance for one of them to find something it cannot act on. Audit
`scripts/` per tree — not just the checks, but anything that shells out to `git`
with an unbounded buffer.

### The named gap is now closed

The Consequences section above records, as an honest gap, that "nothing
mechanically enforces alignment today — no drift check compares the vendored tree
against `bun.lock`", and names `Vendored Snapshot Drift` as belonging in
`scripts/quality/check-drift.ts`. It has been written, and ships with this amendment:
`scripts/drift/check-vendored-snapshot-drift.ts`, wired into the Global Drift Check
gate, skip flag `--skip-vendored-snapshot-drift`.

It asserts two independent things per tree, because either alone is forgeable:

1. the **declared version** in the vendored `package.json` equals the version
   `bun.lock` resolves for the mapped npm package(s), exactly; and
2. the **`git-subtree-split` SHA**, re-derived from commit history at check time,
   equals the one frozen in `scripts/baselines/vendored-snapshots.json`.

(1) alone is weak — the ADR says so itself: that field is a hand-editable string.
(2) is the real proof, and it is what the curated docs already cite. A tree whose
split commit cannot be found, or whose trailer is missing, **fails**; it is never
treated as "nothing to check".

Two findings from writing it, both worth keeping:

- **The trailer cannot be found by path.** `git log -- vendor/<prefix>` misses it
  in 3 of 5 trees, because the squash commit's tree is the upstream content at
  its own root, not at the prefix, so history simplification prunes it. The
  reliable query is `git log --grep='git-subtree-dir: vendor/<prefix>$'` over
  unfiltered history.
- **The blob-hash proof in the bump checklist is wrong for non-ASCII paths.** Git
  quotes them (`"test/…/\346\226\260…"`), so the checklist's `sed` prefix-strip
  cannot match and the files appear to differ while their blob hashes are
  identical. Bun's test suite has CJK filenames and hit this immediately. Pass
  `-c core.quotePath=false`. The checklist has been corrected.

**Still not enforced**, stated plainly rather than implied: the check proves the
snapshot is the tree that upstream tag pointed at, and that the versions agree.
It does **not** re-verify blob-by-blob that nobody hand-edited a vendored file —
that remains the manual `git ls-tree` diff, and `git subtree pull` conflicts
remain the practical backstop.

### Review

Unchanged: **2027-03-03**. Two questions to add at that date. Has anything cited
`@vendor/bun/**` — the tree is 70% of the vendored payload and carries the
heaviest justification burden of the five? And has the Knip regression grown, or
has an upstream tree been vendored whose nested `.gitignore` count makes the
crawl cost worth solving properly rather than accepting?

---

## Amendment 2 — A reading copy fetched at the pins, not committed (2026-12-22)

**Status**: Accepted (founder, 2026-12-22, with the decision to develop this repository in public)

### What changes

`vendor/` leaves the repository and becomes a gitignored folder that `bun run vendor:fetch` fills
(`scripts/dev/vendor-fetch.ts`). Criteria 1, 2 and 4 above, the whole-repository rule and the ban on
imports stand.

- **One record**, `scripts/baselines/vendored-snapshots.json`: per upstream, its repository, its tag
  naming, the version and the commit that tag names. The version repeats the pin in `package.json` so
  that the commit beside it has something to belong to; `vendor:fetch --update-pins` writes both, in
  the commit of the bump.
- **The fetch trusts the commit, not the tag.** It takes one tag, shallow, compares the commit it names
  with the record, and refuses a mismatch. The files are written as upstream stored them, with no
  attribute or filter applied. Nothing in them is run, installed or built.
- **The copy is optional.** No command, test or gate reads it; `bun run doctor` reports one left behind
  by a bump, and never its absence.

### Why

- **Size.** At the last bump the five trees were 116,652 of 144,202 tracked files, four fifths of the
  repository, for a copy that a clone, an editor and every repository-wide search paid for and only an
  agent with a precise question read.
- **The proof was tied to history.** Alignment was read from the `git-subtree-split` line of each import
  commit, which a repository published without its past does not have.
- **The check did not run where it mattered.** `Vendored Snapshot Drift` abstained wherever `vendor/` was
  absent, and CI never checked the folder out. It now reads tracked files only, so CI holds the record to
  the pins, and it fails on any file tracked under `vendor/`.

### Equivalence, measured 2026-12-22

All five were fetched over the committed copies they replace, then compared by path, mode and blob hash:
no difference.

| Upstream      |   Files | On disk | Fetch |
| ------------- | ------: | ------: | ----: |
| `effect`      |   4,921 |   87 MB | 5.7 s |
| `better-auth` |   2,535 |   52 MB | 3.2 s |
| `drizzle-orm` |   3,172 |   43 MB | 3.3 s |
| `hono`        |     559 |  6.5 MB | 1.3 s |
| `bun`         | 105,465 |  751 MB |  45 s |

### What it costs

- **The source is one command and one network call away**, no longer in every checkout. A linked
  worktree has no copy of its own; an agent there reads the main checkout's by absolute path.
- **A `vendor/...` path cited in a document resolves only where the source was fetched**, and only at the
  recorded version. Citations stay useful as addresses in the upstream repository.
- **An upstream that disappears takes its source with it.** The npm packages, which the product is built
  from, are unaffected.

### Alternatives considered

- **Git submodules**: a pinned commit too, but they add a step to every clone and worktree, and Bun's
  size would come back with them.
- **`node_modules` alone**: refused for the reason in the Context. Hono and Better Auth ship no source,
  and no package ships its tests.
