# ADR 030: Adopt Drizzle v1 (`1.0.0-rc.4`) and its Migration-Folder Layout

**Status**: Accepted
**Date**: 2026-09-02
**Decision Makers**: Founder + Architecture Review
**Related**: [Effect 4 Migration (ADR-026)](./026-effect-4-migration.md), [Unified `TIMESTAMPTZ` (ADR-025)](./025-unified-timestamptz-for-dynamic-table-timestamps.md), [`drizzle.md` → Migration Immutability](../../infrastructure/database/drizzle.md), [dependency bump checklist](../../infrastructure/dependency-bump-checklist.md)

---

## Context

Sovrium pinned `drizzle-orm ^0.45.2` + `drizzle-kit ^0.31.10`. Drizzle v1 changes two
things this repository is coupled to in roughly fifteen places: the **shipped
migration-folder layout** and the **runtime apply model**. The coupling spans the runtime
migrator, the binary's embedded-asset manifest, the `Released Migration Immutability` gate,
the E2E spec fixtures, and the documentation.

`1.0.0-rc.4` (2026-06-27) is on the `rc` channel. npm `latest` is still `0.45.2`. Better
Auth's drizzle adapter declares a peer range of `^0.45.2 || >=1.0.0-rc.1 <2.0.0`, so it
accepts the RC.

### Verified upstream mechanism

Read from the installed `node_modules/drizzle-orm/` at `1.0.0-rc.4` and from drizzle-kit's
`up` implementation — **not** from the migration guide.

| Concern              | v0 (`0.45.2`)                                   | v1 (`1.0.0-rc.4`)                                                           |
| -------------------- | ----------------------------------------------- | --------------------------------------------------------------------------- |
| On-disk unit         | `<dir>/<NNNN>_<tag>.sql` + `meta/_journal.json` | `<dir>/<YYYYMMDDHHMMSS>_<name>/migration.sql` (+ an unread `snapshot.json`) |
| Identity             | journal `tag`, ordered by `idx`                 | the **folder name**, ordered by `localeCompare`                             |
| Timestamp            | journal `when` (millisecond)                    | the 14-digit prefix decoded as UTC (**second**)                             |
| Apply decision       | run iff `lastApplied.created_at < entry.when`   | run iff the migration's NAME is not already a row                           |
| A journal is present | required                                        | `readMigrationFiles` **throws**                                             |
| Content hash         | stored, never consulted                         | the fallback in the one-time row back-fill                                  |

On the first boot after an upgrade, `upgradeIfNeeded` adds the `name` and `applied_at`
columns to `__drizzle_migrations` and back-fills existing rows: each row's `created_at`
**truncated to seconds** is matched against `folderMillis`, falling back to the content hash
when a second is ambiguous or the timestamp does not resolve. A row matching nothing throws.

> **A correction that both planning agents got wrong, recorded because it changed the risk
> assessment.** Both independently concluded that the second-precision folder name makes
> the timestamp match MISS, leaving the content hash as the only thing between an upgrade
> and a boot crash — which would have made byte-identity across `drizzle-kit up` a
> single point of failure. Upstream truncates the stored `created_at` to seconds as well,
> so the timestamps match. Measured on this repository: all 14 PostgreSQL and all 14 SQLite
> `when` values fall in **distinct seconds**, so every legacy row matches on the timestamp
> path and the hash is a pure fallback. Byte identity still matters — it is that fallback,
> and it is the immutability contract — but it is not the last line of defence. The lesson
> is procedural: the guide was read twice and was wrong twice; the source was read once and
> was right.

### Other v1 breaks measured against this repository

| Break                                                                   | Blast radius here                                                                                                                                                                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relations()` export removed                                            | 26 dead symbols in two files. RQB was never used — **zero** `db.query.*` call sites — so the graph was deleted rather than ported to `defineRelations`                                                                          |
| `drizzle()` drops the `schema:` option                                  | `DrizzleDB` becomes `ReturnType<typeof drizzlePg>` (replaced by `PortableDb`, ADR-053). Side effect: `schema-sqlite.ts` loses its last TypeScript importer while remaining load-bearing as a STRING path in `drizzle.config.ts` |
| `drizzle-orm/node-postgres` drops the positional-client overload        | `drizzle({ client: pool })`. Two sites, both in `specs/`                                                                                                                                                                        |
| `drizzle-kit drop` removed                                              | the `db:drop` script is deleted; `db:check` is unaffected                                                                                                                                                                       |
| `push --strict` removed                                                 | `strict: true` is rejected by the config schema; `verbose` is unchanged                                                                                                                                                         |
| `drizzle-zod` folded in                                                 | unused here                                                                                                                                                                                                                     |
| `getTableColumns`, `.array().array()`, `.generatedAlwaysAs` string form | 0 affected sites                                                                                                                                                                                                                |

## Decision

**Pin `drizzle-orm` and `drizzle-kit` at exactly `1.0.0-rc.4` now, and convert both
migration trees with `drizzle-kit up`.** Both packages carry exact pins and are bumped in
lockstep, following the Effect and Better Auth precedent.

The core change ships as `feat(database)` — it alters observable upgrade behaviour for
every existing install, so it belongs in the public changelog and takes a minor bump.

## Consequences

**The conversion is irreversible in practice.** `drizzle-kit up` is one-way, drizzle-kit
has no `down`, and a v1 tree cannot be read by a v0 migrator. Rollback is a `git revert` of
the entire change-set, available **only** while no new migration has been generated on top.

**That creates a scheduling window.** No schema change may land between the conversion
commit and the release that ships it, and the conversion ships as its own release.

**The second-granularity tolerance is transition-only.** The immutability gate compares
`whenMillis` exactly within a layout mode, and at second granularity only across the v0→v1
transition, because `drizzle-kit up` truncates `when` when naming the folder and the
sub-second remainder is unrecoverable. A sub-second edit made in the conversion commit
itself is therefore invisible — accepted, because the alternative is failing the conversion.

**`__drizzle_migrations.created_at` becomes mixed-precision.** Rows written before v1 keep
their millisecond value; rows written after carry `folderMillis`, always `*000`. Anything
joining on that column must tolerate both — including `migrate --check`, whose hash-drift
join falls back to a truncated-timestamp match on pre-v1 tables.

**Renaming replaces editing as the severe failure.** Under v0 the danger was a rewritten
timestamp; under v1 it is a changed NAME, which makes the migrator re-run a released
migration. Editing bytes is now the narrower fault. The gate reports both, and labels a
timestamp move within v1 as a RENAME, because that is what it is.

**Kit v1 changed how SQLite `.unique()` is represented, and drops it outright on a column
that also carries an `index()`.** v0 realised a column `.unique()` on SQLite as a named unique
index (`CREATE UNIQUE INDEX <table>_<col>_unique`); v1 models it as a table-level unique
constraint, so the first `db:generate` after the conversion proposed rewriting 9 tables and
dropping 12 unique indexes. Twelve columns were affected; **three** — `auth_oauth_client.client_id`,
`system_automation_pauses.automation_name`, `system_file_storage_metadata.key`, each carrying a
plain `index()` on the same column — got a bare `DROP INDEX IF EXISTS ... _unique` with **no
replacement constraint**, which would have silently removed uniqueness from every deployed SQLite
database. Reproduced minimally on a first generate against an empty directory (so not a diffing
artifact, and fresh installs are affected), with PostgreSQL correct on the identical schema — an
upstream defect, drafted for report.

This upgrade therefore ships **zero schema migrations**: the emitted migration was deleted and the
last converted SQLite snapshot's `ddl` was re-synced to what kit v1 derives from the schema
(12 unique-index entries out, 9 unique-constraint entries in; envelope untouched). Snapshots sit
outside the immutability gate and are never read by the runtime migrator, so this is generation-state
maintenance, not a schema change. Two lasting consequences: the named unique indexes remain in every
deployed database and still enforce uniqueness while being **untracked by the snapshot**; and on
SQLite a `.unique()` sharing a column with an `index()` must never be entrusted to `db:generate` —
every generated SQLite migration is read for `DROP INDEX ... _unique` before it is committed.

**The v0 reader must be kept permanently.** A `git bisect` or checkout to any tag at or
before v0.24.0 lands on the journal layout; a gate that went inert there would be useless
exactly when someone is hunting a migration bug.

## Alternatives Rejected

**Hold for GA.** This was the toolchain agent's stated preference, and the reasoning is
preserved rather than retrofitted: `1.0.0-rc.4` is an RC, the conversion is irreversible,
and the one mechanism that matters most — the first-boot row back-fill — runs exactly once
per install and is unobservable until a real user upgrades. Waiting would have cost
nothing functional. **Rejected by the founder**: the conversion cost is the same before and
after GA and grows with every migration appended in the meantime, while holding means
carrying a second migration-layout model in the documentation and the gate for an unknown
period. Taking it now, as its own release, with the upgrade path pinned by a test, bounds
the risk better than deferring it.

**Skip the immutability gate in CI during the transition.** Rejected. The gate is the only
thing that would catch a botched conversion, and the transition is precisely when it is
most needed. The gate was made dual-mode and landed in the same commit as the layout
change, so it is never red.

**Relocate `drizzle/sqlite/` out from under `drizzle/`.** Tempting, because the nesting
forces an explicit exclusion in every recursive walk over the PostgreSQL set. Rejected:
moving it would rename the SQLite migrations, which is exactly the operation this ADR
declares fatal. The nesting is grandfathered and the exclusions are documented at each site.

**Convert the upgrade-path fixtures.** `__fixtures__/v0.11.0/` and `__fixtures__/v0.22.2/`
stay byte-frozen in the **v0 layout**. Converting them would have made the tests pass
against an already-upgraded tree and silently stopped exercising `upgradeIfNeeded` — the
column upgrade and legacy-row back-fill that every existing install runs exactly once, and
the single riskiest path in this change. A legacy seeder that reproduces what drizzle 0.45
actually wrote (a three-column `__drizzle_migrations`) drives them instead.

## Review

> **Effect 4.0.0 GA (2026-10-05).** `drizzle-orm@1.0.0-rc.4` declares `effect` as an
> optional peer `>=4.0.0-beta.83 || >=4.0.0`, which the GA pin satisfies, and Sovrium
> imports none of drizzle's Effect drivers — so the rc.4 `Schema.TaggedErrorClass`
> import crash (measured 2026-09-12) cannot occur. See ADR-026 Amendment 1.

> **Pin moved to `1.0.0-rc.5` (2026-10-23), both packages in lockstep.** The decision
> above is unchanged; only the RC moved. rc.5's kit had two consequences for `drizzle/`,
> each taken in its own commit, separate from the pin, as this ADR's freeze rule requires.
> The founder ruled on both on 2026-10-23:
>
> 1. **PostgreSQL: snapshot format, ACCEPTED.** rc.5 stores snapshots incrementally, so
>    `db:generate` and `db:check` refuse to run until `drizzle-kit up` rewrites every
>    `drizzle/<folder>/snapshot.json`. That conversion landed with every `migration.sql`
>    byte-identical (sha256 over all 102). The runtime migrator never reads a snapshot,
>    and Released Migration Immutability does not compare them.
> 2. **SQLite: no table rebuild, RULED.** rc.5 wanted to recreate three tables whose
>    column is both `.unique()` and plainly indexed: `auth_oauth_client.client_id`,
>    `system_automation_pauses.automation_name` and `system_file_storage_metadata.key`.
>    Every install already has the unique, as `CREATE UNIQUE INDEX <table>_<column>_unique`.
>    What is wrong is earlier kits' snapshot: it omitted those three `uniques` entries
>    because each column also carries a plain index (upstream drizzle-orm#6060). rc.5
>    reads the omission as a missing constraint. The founder ruled out shipping a rebuild
>    migration. The live shape (the unique index plus the plain indexes) must stay
>    exactly as installs have it, and `db:generate:sqlite` must emit nothing.
>    **Resolved (2026-10-23)** by adding the three missing `uniques` entries to the
>    latest SQLite snapshot (`drizzle/sqlite/20261022150932_notifications/snapshot.json`),
>    which the founder approved. The schema is unchanged, no migration was added, and both
>    `db:generate` branches now report "No schema changes".

Revisit when drizzle v1 reaches GA: drop the RC pin to the GA version, in lockstep, via the
[dependency bump checklist](../../infrastructure/dependency-bump-checklist.md). Vendor a
post-conversion release fixture at that point so the upgrade-path suite also covers v1→v1,
which no fixture exercises today.
