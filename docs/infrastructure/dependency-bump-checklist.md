# Dependency Bump Checklist

When bumping any dependency in `package.json` / `bun.lock`:

1. Run `bun update <pkg>` (or edit `package.json` + `bun install`).
2. Run `bun run quality` and `bun run progress`.

> **`Generated Assets Drift` judges the runtime manifest from SOURCE, never from your `dist/`.**
> Since 2026-11-11 the gate builds the runtime assets into a scratch directory of its own
> on every run and points the generator there (`--dist-dir`), so a stale local `dist/`
> can neither fail the gate nor make a stale manifest read `current`. Before that, a
> present `dist/` was trusted, and a merge that changed a module the islands reach from
> outside `src/presentation/islands/**` (a `src/domain/` kernel, in the case that shipped)
> left a stale `dist/` that certified a stale manifest. If the gate reports the manifest
> stale, it is: regenerate and commit it.
>
> ```bash
> bun run scripts/build/build-runtime-assets.ts
> bun run scripts/build/generate-embedded-runtime-assets.ts
> ```
>
> `bun run build:binary` does the same and also compiles. The generator's own refusal,
> `dist/ is older than the island sources it would be embedded from`, still guards that
> pair of commands; the answer to it is the first command, never an edit.

## The five with their upstream source recorded — one extra command

`bun run vendor:fetch` brings the source of `effect`, `better-auth`, `drizzle-orm`, `hono` and `bun`
at the versions installed
([ADR-031](../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)).
Each version is recorded with its commit, so a bump of any of them records the new one:

```bash
bun run vendor:fetch --update-pins   # commit scripts/baselines/vendored-snapshots.json with the bump
```

It reads the new version from `package.json` (`packageManager` for Bun), asks the upstream host which
commit the tag names, and rewrites that version and commit. For Bun it also rewrites
`licenses/MIT-bun-runtime.txt`, which carries Bun's own notice word for word: read that diff (a new row
can bring an obligation), then run `bun run build:licenses` to embed it. `Vendored Snapshot Drift` fails
a bump that skipped any of it, on CI too. Nothing else moves with it: `bun run vendor:fetch` refreshes a local copy when
someone wants to read it.

- **A tag name is derived, never typed**: `tag` in the record is `effect@{version}`, `v{version}` or
  `bun-v{version}`. If upstream renames its tags, `--update-pins` fails on the missing tag; correct
  the template.
- **A tag that moved is refused.** The fetch compares what the tag names with the recorded commit.
  Find out why upstream moved it before running `--update-pins`.

### Effect

> **The `@effect/ai-*` provider packages move with `effect`** ([ADR-046](../architecture/decisions/046-single-agent-runtime-on-effect-ai.md)
> D7). `@effect/ai-openai-compat` (and `@effect/ai-anthropic`, once installed) is pinned
> exactly at the `effect` version and bumped in the SAME commit:
> `bun add --exact effect@X.Y.Z @effect/ai-openai-compat@X.Y.Z`.
> `grep -c '"effect@' bun.lock` must stay `1`.

> **Review the diff of the emitted schemas**, a patch included: `schemas/app.json` (held by
> `Schema Drift`) and `tmp/config-types.d.ts` (`bun run build:types`). Do not regenerate them
> reflexively: rc.109 to GA changed the JSON Schema emitter three ways while typecheck, Effect
> Diagnostics and the unit suite stayed green (ADR-026 Amendment 1).

### Better Auth

**Re-check these Sovrium-owned overlaps after every Better Auth bump.** Each one
duplicates or compensates for upstream behaviour, so upstream can drift out from
under it silently:

- **Impersonation target protection.** `guardImpersonationTarget` in
  `src/infrastructure/auth/better-auth/admin-role-guards.ts` refuses a target holding any of
  Sovrium's admin-tier roles, beside the upstream guard in `plugins/admin/routes.ts`, with the same
  message (`ADMIN_ERROR_CODES.YOU_CANNOT_IMPERSONATE_ADMINS`). Verify the upstream guard still
  exists, still keys off `adminRoles`, and still uses that wording.
- **`adminRoles` cannot be widened.** `plugins/admin/admin.ts` throws at construction
  for any `adminRoles` entry absent from the `roles` map, and passing `roles` replaces
  `defaultRoles`. If upstream relaxes either constraint, Sovrium's middleware-level
  admit/deny (`isAdminTier`) could be replaced by native config.
- **Admin create-user password length.** `validateAdminCreateUserPassword` applies
  `minPasswordLength`/`maxPasswordLength` to the admin route (Better Auth #4651). Drop the hook if
  upstream validates there.

### Drizzle (`drizzle-orm` + `drizzle-kit`)

`drizzle-orm` and `drizzle-kit` are packages of one repository and are bumped in lockstep: one tag
covers both, and `Vendored Snapshot Drift` fails if they diverge.

> **`drizzle/` is frozen while the pin is an RC** — see
> [ADR-030](../architecture/decisions/030-drizzle-v1-migration-folders.md).

### Hono

`hono` is an **exact pin**: bump it with `bun add --exact hono@X.Y.Z`.

> **Since Hono 5 the Bun adapter is a second package, `@hono/bun`** (exact pin), released
> from the same repository (`adapters/bun/`) on its own version line. The `hono` tag
> holds whatever adapter source that tag carries, which can trail the published
> adapter by a patch (at `v5.0.3` the tree reads `1.0.1`, npm serves `1.0.2`). Only `hono`
> is gated by `Vendored Snapshot Drift`. Bump `@hono/bun` whenever its peer range stops
> admitting the new `hono`, and read the adapter's own release notes: the `hono` migration
> guide does not cover it.

### Bun

> **A Bun bump moves four declarations; the record is the fourth.**
> `scripts/drift/check-bun-version-drift.ts` binds `packageManager`, the AGENTS.md
> `**Runtime**:` line and the AGENTS.md Core Stack row. All four move together or
> the gate is red. CI follows by itself: every job installs the `packageManager` version.
> A laptop does not: `bun upgrade` it to the same one.

> **`@types/bun` is a FIFTH declaration, and the three-source gate cannot see
> it.** `check-bun-version-drift.ts` reads `packageManager` and the two AGENTS.md
> lines — never `@types/bun`. What catches a drifted type package is `Vendored
Snapshot Drift`: its `bun` row holds the `bun-types` version `bun.lock` resolves
> against the runtime `packageManager` declares. So a type-package bump is never a
> standalone patch: it either moves back, or it drags the runtime with it.
>
> **Whichever direction you choose, the text is not the runtime.** Moving the
> three declarations makes the gate green; it does not upgrade the machine you
> work on. CI installs the version `packageManager` names, in every job.

> **A Bun bump is also a type-checker bump** ([ADR-044](../architecture/decisions/044-bun-check-typecheck-gate.md)).
> The `TypeScript` gate is `bun check`, so the TypeScript 7 checker moves with
> `packageManager`, while lint and the declaration emit stay on TypeScript 6.
> Re-run the ADR's parity probe before landing the bump: a sorted diff of
> `bun check --no-pretty --all` against
> `./node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false`
> on the clean tree, and again with a handful of seeded errors in `src/`,
> `specs/` and `scripts/`. A non-empty diff is a semantic divergence between the
> two checkers. Record it in the ADR; do not paper over it.

> **Since Bun 1.5.0, `bun check` has an incremental cache, and the gate refuses it.** With
> `incremental: true` in `tsconfig.json` it writes `tsconfig.bun-check.tsbuildinfo` beside
> `tsBuildInfoFile` and trusts it on the next run. The gate passes `--force`
> (`BUN_CHECK_COMMAND`, the `typecheck` script). If a future Bun renames or drops the flag, the
> gate must stay a whole-program check ([ADR-044](../architecture/decisions/044-bun-check-typecheck-gate.md)).
>
> **A Bun bump moves the compiled binary's size.** `bun build --compile` embeds the runtime:
> 1.5.0 added 48.5 MB to the darwin-arm64 binary. Measure it against the previous runtime
> (put the old `bun` first on `PATH`: `build-binary.ts` spawns `bun` from `PATH`, whatever runs it).

## TypeScript — MANDATORY extra step when bumping `typescript`

> **`typescript` is pinned to major 6 on purpose, and `tsc` on PATH is NOT it.**
> TypeScript 7 is installed alongside as the npm alias `@typescript/native`, solely
> because `@effect/tsgo` (the Effect Diagnostics gate) refuses any compiler below
> major 7. The alias wins the binlink, so `node_modules/.bin/tsc` is **7.1.2**, and
> every deliberate TS 6 invocation addresses the binary by path
> (`./node_modules/typescript/bin/tsc`, exported as `TSC_BIN` from
> `scripts/lib/typescript-check-outcome.ts`).
>
> **Do not "fix" this by bumping `typescript` to 7.** TS 7 deletes the JS compiler
> API: `ts.createProgram` is `undefined`, which breaks the in-binary automation
> validator (`action-handlers/code.ts`) at server startup; `typescript-eslint`
> peer-requires `<6.1.0`; and the `lib.*.d.ts` corpus this section is about moves
> out of `node_modules/typescript/lib/` into
> `@typescript/typescript-<platform>-<arch>/lib/`, which silently breaks the
> generator below. See
> [ADR-027](../architecture/decisions/027-effect-diagnostics-via-tsgo.md).
>
> Bumping the **alias** (`@typescript/native`) changes only the Effect Diagnostics
> compiler and does NOT trigger the regeneration below — the embedded corpus comes
> from the real `typescript` package.
>
> **Never put a `plugins` entry in `tsconfig.json`.** It belongs in
> `tsconfig.tsgo.json`. Any checkout predating ADR-026 still has a patched
> `node_modules/typescript/lib/_tsc.js` (from the retired
> `effect-language-service patch` `prepare` hook) that loads language-service
> plugins during a plain `tsc --noEmit` and perturbs its exit code on a tree with
> zero type errors. Nothing reverts that patch — not `bun install`. If a checkout
> behaves oddly under `tsc`, check `grep -c 'effect/language-service'
node_modules/typescript/lib/_tsc.js` and clear it with
> `rm -rf node_modules && bun install`.

The compiled `sovrium` binary embeds TypeScript's standard `lib.*.d.ts` corpus
(~107 files, ~3.9 MB) so the in-binary `runTypescript` validator can resolve
standard generics like `Record`, `Partial`, `Pick`, `Promise<T>`, `Map`, `Set`,
etc. without filesystem fallback. If the embedded manifest goes stale relative
to the `typescript` version in `bun.lock`, user automations referencing newer
generics will fail at server startup with `TSValidationError: Cannot find name
'X'` (the original v0.6.2 regression).

The embedding is regenerated by `scripts/build/generate-embedded-ts-lib-types.ts`
and invoked from `scripts/build/build-binary.ts` before `bun build --compile`.
**When you bump `typescript`, rerun the binary build (or the generator
directly) and commit the regenerated
`src/infrastructure/automations/typescript-validator/embedded-ts-lib-types.generated.ts`
alongside the lockfile change** — otherwise the binary keeps shipping with the
older lib corpus and the validator silently rejects automations that use newer
ES library types.

### Regenerate

```bash
# Easiest: just rebuild the binary (also embeds the latest lib corpus).
bun run scripts/build/build-binary.ts

# Or run the generator standalone if you only want to refresh the manifest:
bun run scripts/build/generate-embedded-ts-lib-types.ts
```

### Verify

- `grep '"typescript"' bun.lock` matches the version on disk under `node_modules/typescript/`.
- `src/infrastructure/automations/typescript-validator/embedded-ts-lib-types.generated.ts`
  shows a fresh modification timestamp and includes any new `lib.*.d.ts` files
  added by the bump (e.g. `lib.esnext.iterator.d.ts`, etc.).
- `bun test:e2e -- specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts --grep "@regression"` exits 0.

## `pg` — MANDATORY extra step when bumping to v9

**The pg v9 major silently disables TLS certificate verification. Nothing in the repo
will tell you.**

`pg` is a **dev dependency** since the AI listeners moved to Bun's own driver
(`Bun.SQL#listen`, `src/infrastructure/database/pg-notify-listener.ts`): nothing under `src/`
imports it, so it never reaches the compiled binary. It has two consumers left:

- **the specs**: `specs/fixtures/database.ts` and the spec files and helpers that open their own
  `Pool` (`grep -rn "from 'pg'" specs`), against the testcontainers database;
- **`drizzle-kit`**, which uses `pg` as its PostgreSQL driver when it is installed, for
  `db:migrate`, `db:push`, `db:studio` and `db:check` against `DATABASE_URL`.

### Why this bump is invisible

`pg-connection-string` today treats `sslmode=prefer`, `require`, and `verify-ca` as
aliases for `verify-full` — the connection gets Node's TLS default,
`rejectUnauthorized: true`. At **pg v9 / pg-connection-string v3** these adopt libpq
semantics, and `sslmode=require` becomes `rejectUnauthorized: false`
([PR #2709](https://github.com/brianc/node-postgres/pull/2709), merged 2025-04-20).

Every signal you would normally trust stays green:

- **No API change** and **no type error** — the change is in runtime string parsing.
- **Every test passes.** E2E provisions Postgres via `@testcontainers/postgresql`, whose
  `getConnectionUri()` builds a bare `postgres://user:pass@host:port/db` with **no query
  string at all**. No `sslmode` ⇒ the code path that changes is never exercised in CI.
- **drizzle-kit still connects.** Certificate verification simply stops happening.

### Where it still bites

The specs never carry an `sslmode`, so the exposure is a developer pointing `drizzle-kit` at a
remote database whose URL says `sslmode=require` (managed PostgreSQL services commonly mandate it). The engine's guard,
`pinPostgresSslMode` (`src/domain/kernel/sql/postgres-ssl-mode.ts`), runs on the listener's
`Bun.SQL` URL, not on `drizzle.config.ts`'s.

### Before bumping to pg v9

1. **Confirm `pg` is still dev-only**: `grep -rn "from 'pg'" src` prints nothing, and `pg` is
   under `devDependencies`. A new `src/` consumer makes this a production bump again: route it
   through `Bun.SQL` instead.
2. **Do not silence the warning with `uselibpqcompat=true`.** That flag opts _into_ the
   weaker semantics. The correct fix is always explicit `sslmode=verify-full`.
3. **Say it in the commit**: anyone running `drizzle-kit` against a remote database with
   `sslmode=require` must switch to `sslmode=verify-full` to keep certificate verification.

### Verify

- `grep '"pg"' bun.lock` matches the intended major, and `pg` is under `devDependencies`.
- `bun run db:check` still connects to a local database, and a spec that opens its own `Pool`
  (`specs/infrastructure/scaling.spec.ts`) passes.

## `@types/markdown-it` — HELD at exact `14.1.2`, do not bump to 14.2.0

> **markdown-it / linkify-it bumps re-run `pin-linkify-behaviour.test.ts` first.** markdown-it
> 15 ships linkify-it 6, whose defaults changed; `src/infrastructure/markdown/pin-linkify-behaviour.ts`
> restores 14.x autolinking. The 15 bump's parity proof was a SCRATCH harness (real 14.3.2 +
> linkify-it 5.0.2 against the patched renderer: 156 hand cases, 20,000 fuzz inputs, every `.md`
> in the tree) that was never committed — and it MISSED text glued after a balanced nested
> parenthesis (`https://x.com/a_(b_(c))[docs](/docs)`, `…(c))and`, `…(c)),https://y.com`,
> `www.x.com/a_(b_(c))and`), because its corpus had no such adjacency case; the baseline
> (14.3.2 vs a clean 14.1.0) was not the cause, both render those identically. The release
> session found and fixed it. `pin-linkify-behaviour.test.ts` is now the
> committed parity evidence: re-run it on every markdown-it or linkify-it bump, and EXTEND it
> with adjacency cases (what follows a closing delimiter, a port, a mail host) rather than
> trusting a corpus that only tests the link itself.

> **Since markdown-it 15 (2026-10-05) the direct pin is gone.** markdown-it 15 bundles its
> own TypeScript declarations, so Sovrium's `import MarkdownIt from 'markdown-it'` no
> longer reads `@types/markdown-it` at all and the devDependency was removed (Knip
> reported it unused). `@types/markdown-it-container` still depends on it, and the
> `overrides` entry below still holds that transitive copy at exactly `14.1.2` — the hold
> now protects only the container's types. Typecheck is clean with markdown-it 15 types on
> our side and 14.1.2 on the container's. When `@types/markdown-it-container` drops its
> `@types/markdown-it` dependency, delete the override too.

**`@types/markdown-it` is pinned to the exact version `14.1.2` in `package.json`.
`package.json` is strict JSON and cannot carry a comment, so the reason lives here.**

### Why

`@types/markdown-it` ships **two** declaration trees behind an `exports` map:

```json
"exports": { ".": { "import": "./index.d.mts", "require": "./dist/index.cjs.d.ts" } }
```

That split is **not** new in 14.2.0 — 14.1.2 has the byte-identical map. It is harmless
only for as long as the two trees stay structurally identical, because Sovrium reaches
the package from both sides at once:

- `src/infrastructure/markdown/markdown-it-renderer.ts` does `import MarkdownIt from 'markdown-it'`
  → the **import** condition → `index.d.mts` → `lib/`.
- `@types/markdown-it-container@4.0.1` does `import MarkdownIt = require("markdown-it")`
  → the **require** condition → `dist/index.cjs.d.ts`.

Both types meet at the `md.use(container, 'directive', {…})` call.

**14.2.0 broke the invariant**: it added `Utils.isPunctCharCode` to the ESM tree
(`lib/common/utils.d.mts`) without regenerating the bundled CJS declaration
(`dist/index.cjs.d.ts`). The package's own two trees stopped being the same type, and
the call site fails with `TS2345 … Property 'isPunctCharCode' is missing in type 'Utils'`.

This is an upstream **regeneration defect in `@types/markdown-it` itself**, not a
compatibility lag in `@types/markdown-it-container`. Pinning back to the last
self-consistent release is therefore the correct fix, not a workaround.

### What does NOT work

- **`paths` remapping** `markdown-it` → `index.d.mts` does not redirect the container's
  `import = require` specifier; it still resolves through the `require` condition.
- **Rewriting the source** to `import MarkdownIt = require('markdown-it')` is barred by
  `verbatimModuleSyntax` and would land the whole codebase on the _stale_ CJS tree.
- **`^14.1.2` is not a pin** — caret admits 14.2.0 and silently reintroduces the break.
  The range must be exact.
- **An exact range on the DIRECT dependency is not enough either.** It binds our own
  edge and says nothing about a transitive one. `@types/markdown-it-container@4.0.1`
  (2026-09-20) declares `"@types/markdown-it": ">=14"`, which resolved 14.2.0 and
  installed it NESTED at
  `node_modules/@types/markdown-it-container/node_modules/@types/markdown-it`,
  beside the exact 14.1.2 at the root. The hold exists precisely to keep 14.2.0 out
  of the tree, and a `>=` range put it back.

  That copy did **not** fail `bun run typecheck`, which is what makes it worth
  writing down: our source saw 14.1.2's ESM tree and the container saw 14.2.0's
  _un-regenerated_ CJS tree, and since neither carries `isPunctCharCode` they
  agreed by accident. A silent, latent defeat of the hold rather than a build
  break — and it would have become one the moment DefinitelyTyped regenerated
  that CJS tree, which is exactly the event the "when this can be lifted"
  section below is waiting for.

  Fixed with an `overrides` entry — `"@types/markdown-it": "14.1.2"` — the same
  instrument `@better-auth/core` and `@better-auth/oauth-provider` already use
  against caret-ranged transitive copies hoisting beside an exact pin. 14.1.2
  satisfies the container's `>=14`, so nothing is starved. **Check this on the
  LOCKFILE, never the manifest**, after any operation that touches these packages:

  ```bash
  grep -oE '"@types/markdown-it@[^"]+"' bun.lock | sort | uniq -c   # must be exactly one, 14.1.2
  ```

### When this can be lifted

Not when `@types/markdown-it-container` publishes — when **DefinitelyTyped regenerates
`dist/index.cjs.d.ts`** for `@types/markdown-it` so both trees agree again. Test by
setting the range to the candidate version, `bun install`, then `bun run typecheck`.

### Verify

- `grep '"@types/markdown-it"' package.json` shows an exact version, no `^` or `~`.
- Exactly one copy resolves:
  `find node_modules -type d -path '*@types/markdown-it' -not -path '*container*' | wc -l` → `1`.
- `bun fmt --check 'drizzle/**/*.json'` passes. A layout change moves where kit writes its
  generated state, and `.prettierignore` names those paths explicitly — the v1 conversion deleted
  `drizzle/meta/` and `drizzle/sqlite/meta/`, which left all 28 snapshots newly unignored and
  failing `format:check`.
- `bun run typecheck` exits 0.

## `drizzle-orm` / `drizzle-kit` — MANDATORY extra steps, always bumped TOGETHER

Both are pinned **exactly** (`1.0.0-rc.6`, no caret) and must move in lockstep. They share
the migration-folder format — the kit WRITES it, the ORM READS it — so a version skew is
not a type error but a runtime `readMigrationFiles` throw at boot. `1.0.0-rc.6` is on the
`rc` channel; npm `latest` is still `0.45.x`, so `bun update` will not find it and
`bun add drizzle-orm` would silently downgrade you to v0.

Rationale for the pin and for taking v1 pre-GA:
[ADR-030](../architecture/decisions/030-drizzle-v1-migration-folders.md).

### The migration-folder conversion is ONE-WAY

`drizzle-kit up` rewrites `drizzle/**` from the v0 journal layout to v1 folders and
deletes both `meta/_journal.json` files. There is no `down`, and a v1 tree cannot be read
by a v0 migrator, so **rollback is a `git revert` of the whole change-set** — and only
while no new migration has been generated on top. Two scheduling consequences:

- no schema change may land between the conversion commit and the release that ships it;
- the conversion ships as its own release.

### Before bumping

- Read the upstream migration guide, then verify the claims against
  `node_modules/drizzle-orm/` rather than the docs. The v1 apply model was described
  incorrectly by two independent readings of the guide before it was read from source.
- Check for a hoisted second copy — `@better-auth/drizzle-adapter` declares `drizzle-orm`
  as a caret PEER, which lets the resolver install a second copy beside your exact pin:

  ```bash
  grep -c '"drizzle-orm@' bun.lock   # must be 1; add an `overrides` entry if not
  ```

### Convert the migration trees, with a byte-identity gate

Run `up` once per dialect branch — the config selects the branch from `DATABASE_URL`:

```bash
for d in drizzle drizzle/sqlite; do for f in "$d"/*.sql; do shasum -a 256 "$f"; done; done > /tmp/dz-pre.txt

DATABASE_URL=postgresql://placeholder:placeholder@localhost:5432/placeholder bunx drizzle-kit up
DATABASE_URL=file:./drizzle/sqlite-gen.db bunx drizzle-kit up
```

Then **gate on sha256 identity across the move** — every `<folder>/migration.sql` hash must
appear in `/tmp/dz-pre.txt`, in both directions. `drizzle-kit up` is documented to byte-copy
the SQL; a line-ending change would be invisible to every other check and would flip the
whole released set to `edited` in the immutability gate:

```bash
find drizzle -name migration.sql | sort | xargs shasum -a 256 > /tmp/dz-post.txt
comm -3 <(awk '{print $1}' /tmp/dz-pre.txt | sort) <(awk '{print $1}' /tmp/dz-post.txt | sort)
# must print NOTHING
```

Also assert that no `meta/` survives anywhere under `drizzle/`: v1's `readMigrationFiles`
throws on sight of a `_journal.json`, so a stray one is a guaranteed boot failure that no
type check or unit test models.

### Inspect the first generated migration — do not trust it

After the conversion, run BOTH generates and read what they propose before committing anything:

```bash
DATABASE_URL=postgresql://placeholder:placeholder@localhost:5432/placeholder bun run db:generate
bun run db:generate:sqlite
```

A representation change in kit can make it propose a migration for a schema that did not change.
On the v0→v1 conversion it did exactly that on SQLite, and part of the proposal was **destructive**:
kit v1 drops a column's `.unique()` entirely when the same column also carries a plain `index()`,
emitting `DROP INDEX IF EXISTS <table>_<col>_unique` with no replacement. So:

- **Grep every generated SQLite migration for `DROP INDEX`** and confirm each dropped
  `_unique` index is re-created — as an inline `UNIQUE` in a table rebuild, or otherwise.
  A bare drop is silent data-integrity loss on every deployed database.
- If the diff is representation-only, ship **no migration**: delete the emitted folder and re-sync
  the `ddl` array of the last snapshot per affected dialect to what kit now derives, keeping
  `id`, `prevIds`, `version`, `dialect` and `renames`. Snapshots are outside the immutability gate
  and are never read by the runtime migrator, so this is generation-state maintenance. Re-run both
  generates until each prints `No schema changes`.

### Regenerate

- **Embedded assets** — the binary embeds each `migration.sql` by path, so the manifest is
  stale the moment a folder is renamed:
  `bun run scripts/build/generate-embedded-static-assets.ts`
- **CSS candidate corpus** — the Tailwind candidate scan harvests identifiers from `src/`,
  so deleting or renaming source symbols (the v1 upgrade deleted the `relations()` graph)
  changes it: `bun run build:css-assets`
- Both are enforced by the `Generated Assets Drift` step; a missed regeneration fails the
  gate rather than shipping quietly.

### Verify

- `grep '"drizzle-' package.json` shows exact versions on both, no `^` or `~`.
- `grep -c '"drizzle-orm@' bun.lock` → `1`.
- `bunx drizzle-kit --help` — confirm the subcommand set (v1 removed `drop`; `check` and
  `up` remain). Delete any package.json script for a removed subcommand.
- Config keys — v1 rejects `strict`. Load both branches and confirm no zod validation
  error: `DATABASE_URL=… bunx drizzle-kit check` and `bunx drizzle-kit check`.
- **The upgrade-path test on BOTH dialects.** The SQLite lane runs by default; the
  PostgreSQL lane SKIPS silently without its env, so check for **0 skip**, never 0 fail:

  ```bash
  RUN_PG_MIGRATION_TESTS=1 TESTCONTAINERS_RYUK_DISABLED=true \
    DOCKER_HOST=unix://$HOME/.colima/default/docker.sock \
    bun test src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts
  ```

  A green run that skipped the PG lane is not dual-dialect coverage, and this is the only
  test that exercises `upgradeIfNeeded` — the first-boot column upgrade and legacy-row
  back-fill that every existing install will run exactly once.

- `bun run scripts/drift/check-released-migration-immutability.ts` — needs `git fetch --tags`
  first. On a layout transition its scope line must name both modes.
- No phantom diff: `bun run db:generate && bun run db:generate:sqlite` must leave
  `git status --porcelain drizzle/` EMPTY. The v1 snapshot upgrade rewrites `snapshot.json`
  wholesale (v0 `tables`/`enums`/… → a flat `ddl` array), so a phantom diff here means the
  next real migration would be generated against a wrong baseline.
- `bun run typecheck` exits 0.

## `@tanstack/react-table` — MANDATORY extra steps on a MAJOR bump

**Pinned exactly (`9.2.4`, no caret), house style for every `@tanstack/*` package.** A
caret is not a hold: `^9.2.4` admits `9.9.x` on the next `bun install`.

The v8 → v9 upgrade is the reference case for what a major here costs: it replaced the
single `useReactTable` hook with an explicit feature registry, removed
`table.getState()`, made `TFeatures` the first generic on every container type, went
ESM-only, and added `@tanstack/react-store` as a new runtime dependency. It touched 21
files and required a new house-pattern module. Budget a major accordingly; a patch or
minor inside a major is genuinely routine.

### What breaks LOUDLY (safe — the compiler stops you)

Every container-type generic, `useReactTable` itself, and three renames: `sortingFn` →
`sortFn`, state slice `columnSizingInfo` → `columnResizing`, and **`VisibilityState` →
`ColumnVisibilityState`** — the last of which is **absent from the upstream migration
guide**. Do not treat that guide as a complete list of renames.

### What breaks SILENTLY (the reason this section exists)

Three changes typecheck clean and change behaviour:

1. **Shift-click range selection defaults ON** inside `row.getToggleSelectedHandler()`.
   Left alone, a shift-click selects a _span_ of rows where every shipped Sovrium grid
   selects exactly one. The grid pins `enableRowRangeSelection: false`. Re-verify this
   flag on every major.
2. **`getIsSomeRowsSelected()` semantics moved** — indeterminate-checkbox logic needs
   re-checking against the real instance, not against the v8 meaning.
3. **`useTable` returns a fresh object every render.** Confirmed at source
   (`node_modules/@tanstack/react-table/dist/useTable.js`): the core instance is stable
   in `useState`, but the _returned_ value is
   `useMemo(() => ({...table, options: tableOptions, state}), [table, tableOptions, state])`
   over a fresh options literal. v8's `useReactTable` was identity-stable. Any
   `useCallback`/`useMemo`/`useEffect` keyed on `[table]` therefore re-allocates every
   render. Grep for `[table]` and `[table,` after the bump and judge each hit.

**No test can fail on any of the three.** The E2E suite covers behaviour, and the
first two produce plausible-looking behaviour rather than an error; the third is a
performance characteristic. Read them, do not wait for a red gate.

### The performance-budget marker THROWS — it does not report

`scripts/drift/check-performance-budget.ts` matches TanStack Table by substring over minified
chunk source, and `assertMarkersAreLive` **throws** when a heavy-library marker matches
zero chunks. A major that minifies the current marker away therefore fails the gate
outright rather than degrading quietly. Re-measure against a real build — never pick a
replacement from documentation:

```bash
bun run scripts/build/build-runtime-assets.ts
for m in rowSortingFeature columnResizing tableFeatures createFilteredRowModel; do
  printf '%-24s %s\n' "$m" "$(grep -l "$m" dist/island-chunks/*.js | wc -l)"
done
```

Pick a candidate scoring exactly **1**: `0` is dead (it would throw) and `>1` inflates
the duplication ratio and fails a healthy build. Prefer a **string literal** over an
identifier — literals survive minification — and prefer a name unique to this library
over a generic word like `columnResizing`, which any resizable grid could emit. Markers
are OR-matched, so keep exactly one. Record the readings in the docstring.

### Import surface

Import only from `@tanstack/react-table`. A direct `@tanstack/table-core` import fails
`bun run clean` with `Unlisted dependencies` — it is transitive, not declared.

### Regenerate

The grid is bundled into the island chunks, so any version change moves the client
bundle and staleness the embedded manifest:

```bash
bun run scripts/build/build-runtime-assets.ts
bun run scripts/build/generate-embedded-runtime-assets.ts
bun run build:css-assets   # the candidate scan harvests identifiers; feature names moved
```

Both are enforced by the `Generated Assets Drift` step.

### Verify

- `grep '"@tanstack/react-table"' package.json` shows an exact version, no `^` or `~`.
- One copy of every TanStack package, and no newly duplicated store:

  ```bash
  grep -oE '"@tanstack/[a-z-]+@[^"]+"' bun.lock | sort | uniq -c   # every line must be 1
  grep -oE '"use-sync-external-store@[^"]+"' bun.lock | sort -u    # must stay a single entry
  ```

- `./node_modules/typescript/bin/tsc --noEmit` exits 0 (never a bare `tsc` — that is TS 7).
- `bun run clean` reports no `Unlisted dependencies`.
- `bun run scripts/drift/check-performance-budget.ts` — marker live, ratio 1.00, four budgets under.
- `bun run scripts/drift/check-island-payload-budget.ts` — the grid is lazy, so the eager
  closure should barely move; a jump means it stopped being lazy.
- Targeted E2E, highest signal first:
  `specs/pages/data-components/data-table/interactions-and-configuration.spec.ts`,
  `display-and-layout.spec.ts`, `server-side-search.spec.ts`, and
  `cell-editing-and-row-action-coexistence.spec.ts` — the last is the one that catches a
  missing `enableRowRangeSelection: false`.

## Held in the 2026-12 upgrade, and what lifting each one takes

Measured one package at a time on the tree of 2026-12-19 with Bun 1.5.0: the bundler upgrade
alone keeps every gate green, so each row below is the package's own effect. A held package keeps
its base `package.json` range and its base `bun.lock` entries, byte for byte.

| Package       | Held at | Taking it means                                                                                  |
| ------------- | ------- | ------------------------------------------------------------------------------------------------ |
| `@types/ssh2` | 1.15.6  | no 2.x published; every type the engine reads is unchanged in ssh2 2.0.0. Take 2.x when it ships |

No dependency stays held without a row above. Taken at their latest release on 2026-12-20:
`@base-ui/react` 1.10.0, `@tanstack/react-virtual` 3.15.4, `tailwind-merge` 3.7.3,
`react-resizable-panels` 4.27.5 and cmdk's Radix dependencies, with their island ceilings and
chunk counts raised by dated, measured rows. cmdk's `@radix-ui/react-dialog` is now resolved to a
refusing stub in the island build (`src/infrastructure/assets/cmdk-dialog-stub-plugin.ts`), so a
float of cmdk's Radix dependencies costs the command island almost nothing.

Also released on 2026-12-20: `eslint-plugin-unicorn` 81 (its `no-null` held to value positions);
`@playwright/test` and `playwright` 1.66.1 (Chromium 160, Firefox 162), whose Linux-minted snapshot
baselines `update-snapshots.yml` re-mints; `shadcn` 4.24.1 (the
registry snapshot is byte-identical); and the `desktop/` shell, its Tauri crates (`tauri` 2.13.1,
every crate to its latest semver-compatible release in `Cargo.lock`) moved together with the npm
packages that pair with them (`@tauri-apps/*`, `vite` 8.4.4), while the packages it shares with
the engine follow the engine (`desktop/vite-plugin-engine-source.test.ts`). Tauri 3 is published
as alphas only and is not taken.

Not a hold: `typescript` stays `^6` on purpose. The type checker is `bun check` (TypeScript 7,
[ADR-044](../architecture/decisions/044-bun-check-typecheck-gate.md)); the `typescript` package
is TypeScript 6, kept for lint and the declaration emit, which TypeScript 7 has no JavaScript API
for. `bun outdated` lists it in the root and in `desktop/` for that reason.

Lifted since: `lucide-react` 1.79.0 to 1.94.0. It redraws icons and renames or removes none. Taking
a lucide release that redraws means: re-export the console's design reference
(`bun run design:console --check`), regenerate the embedded licences and runtime assets, look at
each redrawn icon Sovrium names (configs, library blocks, overlays, named imports) live in light
and dark, and have `update-snapshots.yml` re-mint the Linux baselines.

Lifted since: `markdown-it` 15.0.3 to 15.1.1 with `linkify-it` 6.1.2. Six rendered outputs moved
and were accepted, none pinned back (DEC-1965 in `docs/user-stories/decisions.md`);
`pin-linkify-behaviour.test.ts` records each one, so a later bump that moves it again shows.

## Related docs

- `@docs/infrastructure/framework/effect.md` — Vendored Upstream Source section
- `@docs/infrastructure/framework/better-auth.md` — Vendored Upstream Source section
- `@docs/infrastructure/dependency-sustainability.md` — Version Pinning Strategy
- `@docs/infrastructure/database/drizzle.md` — Migration Immutability (the contract the drizzle bump must preserve)
- `@docs/architecture/decisions/030-drizzle-v1-migration-folders.md` — why v1 was taken pre-GA
- `@docs/infrastructure/ui/tanstack-table.md` — the v9 API and the `table-features.ts` house pattern
