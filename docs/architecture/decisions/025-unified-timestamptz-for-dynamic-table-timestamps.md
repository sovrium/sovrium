# ADR 025: Unify Dynamic-Table Timestamp Columns on `TIMESTAMPTZ`

**Status**: Accepted
**Date**: 2026-07-31
**Decision Makers**: Architecture Review
**Related**: [Runtime SQL Migrations (ADR-003)](./003-runtime-sql-migrations.md), [Dynamic-Table Id Shape Alignment (ADR-016)](./016-dynamic-table-id-shape-alignment.md), [Soft Delete by Default (ADR-007)](./007-soft-delete-by-default.md)

---

## Context

Sovrium creates its per-app record tables at boot, from config, via the runtime DDL generator (ADR-003). For the same logical column — `created_at` — that generator today emits **two different PostgreSQL types depending on how the column came to exist**, and nothing in the platform reconciles them.

### The split

There are **three** emission sites, producing **two** types:

| #   | Site                                                                                                     | When it fires                                                                                                         | Postgres type                        | SQLite type            |
| --- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------- |
| 1   | `table-operations/column-generators.ts:153` (`timestampColumnType`), emitted at `:163` / `:175` / `:184` | **Intrinsic** — table declares no `created_at` / `updated_at` / `deleted_at` field, so the generator adds one         | `TIMESTAMPTZ`                        | `TEXT`                 |
| 2   | `sql/sql-type-mappings.ts:62-64`                                                                         | **Declared** — the config author writes a field of type `created-at` / `updated-at` / `deleted-at`                    | `TIMESTAMP` (**no** zone)            | `TEXT`                 |
| 3   | `schema-migration/migration-statements.ts:78-86`                                                         | **Backfill** — an existing table is missing an intrinsic timestamp column and gains it via `ALTER TABLE … ADD COLUMN` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | — (Postgres-only path) |

So a config author who writes nothing gets `timestamptz`; a config author who writes the field out explicitly — arguably the more deliberate act — gets `timestamp without time zone`. Two of the three sites agree; the odd one out is the one a user can trigger from config.

There is no ADR covering this, and the two inline comments that touch it **contradict each other**:

- `column-generators.ts:149-153` describes `TIMESTAMPTZ` as the Postgres timestamp type, with no mention of the declared path.
- `timezone-handling.spec.ts:29-31` states "TIMESTAMP WITHOUT TIME ZONE (default for created-at, updated-at)" — describing the declared path as if it were the default.

Neither is wrong about the code it sits next to. Both are wrong as a statement about the platform. `docs/user-stories/as-developer/tables/field-types/cross-cutting/timezone-handling.md` already carries a **Known inconsistency** note flagging the split and deferring it to "a separate change requiring its own ADR and migration". This is that ADR.

### The migration detector is blind to the difference

`normalizeDataType` (`schema-migration/type-utils.ts:16-33`) collapses the two:

```ts
if (normalized.startsWith('timestamp')) return 'timestamp'
```

Verified by running the function against the live tree:

```
normalizeDataType('timestamp without time zone') → 'timestamp'
normalizeDataType('timestamp with time zone')    → 'timestamp'
normalizeDataType('TIMESTAMPTZ')                 → 'timestamp'
```

`doesColumnTypeMatch` therefore reports a match, `findTypeChanges` (`column-detection.ts:117-128`) emits nothing, and **no `ALTER` ever fires between the two forms**. That blindness is currently a _safety property_: it is the only reason existing deployments have never been surprised. It is also the reason changing site 2 alone would be a silent no-op for every deployed database — new tables would get `timestamptz`, every existing table would keep `timestamp` forever, and the split would become permanent and invisible rather than merely present.

`generateAlterColumnTypeStatement` (`type-utils.ts:60-98`) has no `AT TIME ZONE` clause anywhere. Its only timestamp branch is `TEXT → TIMESTAMPTZ`.

### Blast radius is narrower than it looks

`findTypeChanges` reaches only fields the config **declares** — `filterModifiableFields` iterates `table.fields`, and intrinsic columns are by definition absent from that array. Intrinsic `created_at` / `updated_at` / `deleted_at` columns are therefore never type-reconciled at all, in either direction. Only **declared** `created-at` / `updated-at` / `deleted-at` fields are in scope for any ALTER this ADR authorises.

### No session `TimeZone` is pinned — and this is the crux

A repo-wide search finds **no** `SET TIME ZONE`, no `SET TIMEZONE`, no `TimeZone` GUC configuration, and no `PGTZ` / `TZ` handling anywhere under `src/`. `db-bun.ts` builds the Postgres client with `drizzlePg({ connection: { url, max } })` and nothing else. The session `TimeZone` is therefore whatever the **database server's** `timezone` setting says — not the application host's, and not UTC by contract.

Both the declared column default (`sql-column-generators.ts:122-123` → `DEFAULT CURRENT_TIMESTAMP`) and the `created-at` trigger (`generators/trigger-generators.ts` → `NEW.created_at = CURRENT_TIMESTAMP`) write `CURRENT_TIMESTAMP`, which in PostgreSQL is a **`timestamptz`**. Assigning a `timestamptz` to a `timestamp without time zone` column applies an implicit cast that **converts to the session `TimeZone` and discards the offset**.

The consequence is the whole risk of this ADR:

> The naive values sitting in today's `timestamp` columns are **wall-clock time in the database server's `TimeZone`**. They are UTC only if that server's `TimeZone` is UTC.

This immediately disqualifies the reflexive conversion. `USING col AT TIME ZONE 'UTC'` _asserts_ the naive values are UTC; on a non-UTC server that assertion is false and it shifts **every row** by the server's offset. It must not be recommended by default.

---

## Decision

**Unify all three emission sites on `TIMESTAMPTZ` for PostgreSQL. Convert existing columns with the default `timestamp → timestamptz` cast (no `USING` clause). Do not fire that conversion automatically at boot — gate it behind an explicit operator opt-in with a `TimeZone` preflight.**

### 1. New columns are `TIMESTAMPTZ` on every path

`sql-type-mappings.ts` maps `created-at` / `updated-at` / `deleted-at` to `TIMESTAMPTZ`, matching sites 1 and 3. Every newly created table and every newly added column is unified from the moment this ships. This half carries **zero** risk: there is no data to convert.

### 2. The detector learns to tell them apart

`normalizeDataType` stops collapsing `timestamp with time zone` into `timestamp`. `timestamptz` / `timestamp with time zone` normalise to `timestamptz`; `timestamp` / `timestamp without time zone` normalise to `timestamp`. Without this, decision 1 is a permanent silent no-op on every existing database.

### 3. The conversion clause is the **default cast** — no `USING`

```sql
ALTER TABLE <t> ALTER COLUMN <c> TYPE TIMESTAMPTZ
```

PostgreSQL's default `timestamp → timestamptz` cast interprets the naive value **in the session `TimeZone`**. That is the _same_ GUC that governed the implicit `timestamptz → timestamp` cast applied when `CURRENT_TIMESTAMP` was written. The conversion is therefore the exact inverse of the write, and the instant is preserved.

**The assumption this rests on, stated plainly:**

> The database server's `TimeZone` setting has been **constant** across the life of the data, and is the **same at conversion time as it was at write time**.

Note what the assumption does _not_ require. It does not require UTC. A server pinned to `Europe/Paris` for its whole life converts correctly, because the default cast resolves the offset **per value** using that zone's DST rules at that value's own instant — the same resolution the write-time cast used.

**What `AT TIME ZONE 'UTC'` buys:** nothing. On a UTC server it is identical to the default cast. On any other server it is wrong. It is strictly dominated and is not used.

### 4. Two ways the assumption can be violated

**(a) The server's `TimeZone` was changed at some point in the deployment's life.** Rows written before the change and rows written after are naive wall-clock in _different_ zones. No single clause is correct for both — the information needed to tell them apart (which zone was in effect at write time) was discarded by the write-time cast and is unrecoverable from the column. Whichever clause is chosen, one cohort shifts by the difference between the two offsets. **There is no correct automated conversion for this case**, and the ADR does not pretend otherwise: such a deployment must reconstruct the boundary from its own operational records, or accept the shift on the older cohort.

**(b) DST fall-back ambiguity, on any non-UTC server with DST.** In `Europe/Paris`, `2024-10-27 02:30:00` occurs twice — once at UTC+02:00 and once at UTC+01:00. The naive stored value cannot distinguish them. PostgreSQL picks one. Rows written during that repeated hour are therefore a coin-flip to land one hour off. Bounded (one hour per year, per zone) but real.

Both violations disappear on a UTC server. That is the practical case: the official `postgres` Docker image, managed Postgres services, and Testcontainers all default the server to UTC. **UTC is the realistic case, not the guaranteed one** — hence decision 5.

### 5. The conversion is gated, not automatic

The `timestamp → timestamptz` reshape is emitted **only** when the operator has opted in via an environment variable (a one-time platform data migration is an operator concern, not schema-author intent: [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) D3). Default is off.

- **Off (default)**: the detector _sees_ the drift and logs one actionable WARN per affected `table.column`, naming the opt-in. It emits no DDL. Every existing deployment boots exactly as it does today.
- **On**: a **preflight** reads the session `TimeZone`. If it is not UTC, the migration **aborts with an actionable error** naming the observed zone and the two violation modes above, requiring a second, explicit acknowledgement to proceed. If it is UTC, the ALTER is emitted.

This is the direct lesson of the v0.12.0 incident (`docs/infrastructure/database/drizzle.md`): a migration change that was correct for fresh installs crashed **every** self-hosted upgrade at boot, and the failure was invisible to typecheck, unit tests, and quality. Two production apps run this code today.

Note the distinction from that incident: these are **dynamic user tables created from config at boot**, not `drizzle/` migration files, so migration-file immutability does not directly apply. What _does_ apply is the boot-time `ALTER` path — the mechanism by which an upgrade can fail a running deployment.

### 6. Naming the outage risk explicitly

`ALTER TABLE … ALTER COLUMN … TYPE` from `timestamp` to `timestamptz` is **not** a metadata-only change: PostgreSQL rewrites the entire table and holds an `ACCESS EXCLUSIVE` lock for the duration. On a large records table that is a boot-time outage, taken while the operator is watching a deploy rather than a maintenance window. Gating turns it into a scheduled act.

### 7. SQLite is unaffected and is left alone

Nothing changes on SQLite, and nothing is at risk there:

- `mapPostgresTypeToSqlite` already maps `TIMESTAMPTZ`, `TIMESTAMP`, `DATE`, and `TIME` all to `TEXT`. Decision 1 is a literal no-op through that function.
- SQLite timestamps are written by `SQLITE_ISO_NOW` = `strftime('%Y-%m-%dT%H:%M:%fZ','now')` (`sql/dialect-ddl.ts:218`). SQLite's `'now'` modifier is defined to produce **UTC**, and the format string emits an explicit `Z`. The stored value is unambiguous.
- The read-path normalisation at `record-transformer.ts:52-66` appends `T`/`Z` only to the legacy bare `YYYY-MM-DD HH:MM:SS` shape that SQLite's own `CURRENT_TIMESTAMP` produces — which SQLite also emits in UTC. The comment there already documents why the `Z` must be appended _before_ parsing (otherwise `new Date()` reads it as local and shifts the instant). Both shapes are UTC; the normalisation preserves the instant.
- The engine never emits `ALTER COLUMN` on SQLite. `migration-statements.ts` routes type/nullability/default changes on SQLite to the recreate-and-copy path. For a `TEXT → TEXT` non-change, there is nothing to reconcile.
  **Note, 2026-09-20.** This bullet originally justified that routing with `SQLite has no ALTER COLUMN at all`. That premise no longer holds: support is version-dependent — none at SQLite 3.51 (the system library a macOS host links), nullability only (`SET NOT NULL` / `DROP NOT NULL`) at 3.53 (what Bun bundles on Linux, where the shipped binary runs). The routing is unchanged and deliberate regardless, because recreate-and-copy is the one path that behaves identically on every host. Full account: the `generateColumnReshapeStatements` comment in `src/infrastructure/database/schema-migration/migration-statements.ts`.

The SQLite path is, on this specific point, **more correct today than the Postgres declared path**: it stores an explicit UTC instant with no dependence on a server GUC.

### 8. Follow-up, not part of this decision: pin the session `TimeZone` to UTC

Sovrium **should** pin the Postgres session `TimeZone` to UTC going forward, so that future writes stop depending on an unpinned server GUC. This is separate hardening, deliberately **not** bundled here, and it carries an ordering trap severe enough to state as a rule:

> **Convert first, pin second.** Pinning the session to UTC _before_ converting makes the default cast interpret every naive value as UTC — i.e. silently turns it into `AT TIME ZONE 'UTC'` — which is exactly the wrong conversion on a non-UTC server. If pinning must come first, the conversion must then carry an explicit `USING col AT TIME ZONE '<the zone that was actually in effect>'`.

### 9. Follow-up, not part of this decision: the inert `timezone` field property

`date` and `datetime` fields each declare **two** near-homonymous properties. They are not interchangeable:

| Property               | File                                       | Status                                                                                                                     |
| ---------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `timeZone` (capital Z) | `datetime-field.ts:64`, `date-field.ts:66` | **Live.** Read by `display-formatter.ts:204` and `:297` for display formatting and response metadata.                      |
| `timezone` (lowercase) | `datetime-field.ts:58`, `date-field.ts:59` | **Inert.** Read by nothing. Verified: no consumer anywhere in `src/`, and it never reaches `src/infrastructure/database/`. |

`datetime` maps unconditionally to `TIMESTAMPTZ` (`sql-type-mappings.ts:37`) whether or not `timezone` is present. Consequently **`APP-TABLES-TIMEZONE-002` — "should use TIMESTAMP WITH TIME ZONE for timezone-aware datetime fields" — passes for the wrong reason**: it sets `timezone: 'UTC'` and asserts `timestamp with time zone`, but would pass identically with the property removed. The spec proves nothing about the property it names.

Recommendation: **delete the lowercase `timezone` from both field schemas** (it is one of the ~40 inert config properties this repo tracks, and it is actively misleading because a reader reasonably assumes it selects the column type), and rewrite `TIMEZONE-002` to assert what is actually true — that `datetime` is `timestamptz` unconditionally. The `timeZone` property must **not** be touched.

---

## Rationale

### 1. `TIMESTAMPTZ` is the correct type; `TIMESTAMP` is the accident

`created_at` / `updated_at` / `deleted_at` record **when something happened** — an instant. `timestamp without time zone` cannot represent an instant; it represents a wall-clock reading with no zone, which is only meaningful alongside out-of-band knowledge of which zone was meant. Storing an event time in it is a category error. Every other site in the codebase already gets this right.

### 2. The majority of the codebase already emits `TIMESTAMPTZ`

Two of three emission sites, plus the `datetime` field type, plus `formulaResultTypeMap`'s `datetime` / `timestamp` entries, all emit `TIMESTAMPTZ`. Unifying _downward_ would mean changing more code to a worse type.

### 3. Silence is not safety, it is deferred surprise

The detector's current blindness has protected deployments only because nobody has changed the mapping. The moment anyone does — for any reason, including a well-meaning "fix" — the split becomes permanent and undetectable. Teaching the detector to see it, while gating what it does about it, converts an invisible landmine into a visible, scheduled decision.

### 4. Gating is what the v0.12.0 incident bought us

That incident's lesson was not "never change migrations". It was: **a change that is correct for fresh installs can be fatal for upgraders, and the difference is invisible to the whole test suite.** The gate is the mechanism that keeps that lesson applied here. `allowDestructive` (`migration-statements.ts:90-98`) is the existing in-repo precedent for exactly this shape — a schema change that is fine in principle but requires an explicit "yes, I understand the data consequence".

### 5. The default cast is the only conversion that is correct without extra knowledge

Every alternative clause requires the platform to _know_ something it cannot observe: `AT TIME ZONE 'UTC'` requires knowing the writes were UTC; `AT TIME ZONE '<zone>'` requires knowing the zone. The default cast requires only that the server has not changed its own mind — a condition the operator can verify, and which the preflight makes them confront.

---

## Consequences

### What an operator observes on upgrade

**Default (gate off) — the common case:**

1. Boot is unchanged. No DDL runs. No lock is taken. No downtime.
2. For each declared `created-at` / `updated-at` / `deleted-at` field on an existing table, one WARN line appears in the boot log naming the table, the column, the current type, the target type, and the opt-in variable.
3. Any table created _after_ the upgrade gets `timestamptz` immediately. A deployment can therefore end up with both types across different tables — visibly, with a log line explaining why, rather than silently.

**Gate on, UTC server:**

1. Preflight reads the session `TimeZone`, sees UTC, proceeds.
2. `ALTER TABLE … TYPE TIMESTAMPTZ` runs per affected column. Each takes an `ACCESS EXCLUSIVE` lock and rewrites the table. Boot blocks for the duration — seconds on a small table, materially longer on a large one.
3. Instants are preserved exactly. API responses are byte-identical (the ISO-8601 serialisation is unchanged).

**Gate on, non-UTC server:**

1. Preflight fails. Boot aborts with an error naming the observed zone and both violation modes, and the acknowledgement required to override.
2. The operator's real choice at that point is: pin the server to UTC and re-derive, accept the DST-ambiguity risk and acknowledge, or leave the gate off.

### Positive

- One timestamp type for one logical concept, across intrinsic, declared, and backfill paths.
- The migration detector stops lying about type equality — a correctness win beyond timestamps.
- The `TIMESTAMP`/`TIMESTAMPTZ` split becomes _visible_ (a WARN) instead of silent.
- Every new deployment and every new table is unified from day one, at zero risk.
- The unpinned-`TimeZone` dependency is now documented rather than latent.

### Negative

- **A deployment can hold both types simultaneously**, for as long as the operator leaves the gate off. Mitigated by the WARN and by the fact that both types serialise identically through the API.
- **The conversion is an operator action, not an automatic one.** Deployments that never opt in never converge. This is a deliberate trade: correctness-under-observation over convergence-by-default.
- **A table-rewriting `ALTER` remains available at boot**, gated. Large-table operators must schedule it.
- **A server that changed its `TimeZone` mid-life has no correct automated path.** Named, not solved.
- **DST fall-back ambiguity is unfixable on a non-UTC DST server** — up to one hour of rows per year may convert one hour off.

### Rollback

The reverse `ALTER … TYPE TIMESTAMP` applies the inverse default cast and round-trips correctly **under the same assumption** (server `TimeZone` unchanged between the two operations). Rollback is therefore available but inherits the identical caveat — it is not a free undo, and on a server whose zone changed _between_ the convert and the rollback it will shift rows.

### Configuration changes

- `sql/sql-type-mappings.ts:62-64` — `created-at` / `updated-at` / `deleted-at` → `TIMESTAMPTZ`.
- `schema-migration/type-utils.ts:21` — `normalizeDataType` distinguishes `timestamptz` from `timestamp`.
- `schema-migration/type-utils.ts:70-95` — `generateAlterColumnTypeStatement` gains a `timestamp → timestamptz` branch emitting **no** `USING` clause.
- `schema-migration/column-detection.ts` (or its caller) — gate + preflight + WARN.
- New env var for the opt-in, documented in `.env.example` and the infra docs.
- `specs/tables/field-types/cross-cutting/timezone-handling.spec.ts` — `TIMEZONE-001`, `TIMEZONE-004`, and the corresponding `@regression` steps currently assert `timestamp without time zone` and must be rewritten. `TIMEZONE-002` must be rewritten per decision 9.
- `docs/user-stories/as-developer/tables/field-types/cross-cutting/timezone-handling.md` — the **Known inconsistency** note is replaced by a pointer to this ADR, and the affected criteria are restated.

---

## Alternatives Considered

### Alternative B: Unify downward on `TIMESTAMP` (without zone)

**Approach**: Change sites 1 and 3 to `TIMESTAMP`, matching the declared path. No conversion needed for declared columns.

**Rejected because**:

- It standardises on the type that **cannot represent an instant**. `created_at` is an instant. This trades a split for a uniform correctness bug.
- It is the _larger_ change: two of three emission sites plus `datetime` plus the formula result map would move, versus one.
- It still requires converting the intrinsic columns of every existing deployment — in the direction that **destroys** information (offset discarded), and irreversibly.
- It deepens the dependence on the unpinned server `TimeZone` rather than removing it.

### Alternative C: New tables only — change the mapping, leave the detector blind

**Approach**: Change `sql-type-mappings.ts` and stop. New tables get `timestamptz`; existing columns keep `timestamp`; the detector never notices.

**Rejected because**:

- **It makes the split permanent and invisible.** The two types diverge across a single deployment with no signal anywhere — no log, no drift check, no ALTER. This is strictly worse than today, where at least both paths are consistent per-column-origin.
- It defers the real problem to whoever next has to reason about an old table's timestamps, without leaving them any evidence that the problem exists.
- The gated design of this ADR _contains_ Alternative C as its default-off state — but with a WARN, so the divergence is observable and the conversion is one env var away. That is the same conservatism with none of the silence.

### Alternative D: Leave the split entirely

**Approach**: Document it and move on. Do not touch code.

**Rejected because**:

- It leaves the migration detector asserting a false type equality — a latent hazard beyond timestamps, since `normalizeDataType` is shared.
- It leaves two inline comments contradicting each other, which is how this was found in the first place.
- The split is user-reachable: writing out a `created-at` field explicitly — the more careful thing to do — silently gets the worse type. That is a config-surface trap, not merely an internal inconsistency.

### Alternative E: Convert automatically at boot with `USING col AT TIME ZONE 'UTC'`

**Approach**: Fire the ALTER unconditionally on upgrade, asserting the naive values are UTC.

**Rejected because**:

- **It corrupts data on any non-UTC server**, shifting every row by the server's offset, with no error and no way for the operator to notice from the outside. The values remain plausible.
- It is redundant where it is correct: on a UTC server it is identical to the default cast.
- Firing at boot repeats the v0.12.0 failure shape — a change that passes every test on a fresh install and breaks running deployments.

---

## Review Date

**2027-01-31** (6 months)

### Review Questions

1. Has any operator enabled the gate? Did the preflight fire, and was its error actionable enough to resolve without support?
2. Has the session-`TimeZone` pin (decision 8) shipped? If so, did it land **after** conversion in every deployment, per the ordering rule?
3. How many deployments still show the WARN? Is default-off converging in practice, or should a later ADR make conversion default-on for greenfield-since-025 installs?
4. Did splitting `normalizeDataType` surface any _other_ type pair that was silently comparing equal?
5. Has the inert lowercase `timezone` property been deleted, and was `timeZone` left intact?
6. Did any deployment hit violation mode (a) — a mid-life server `TimeZone` change? How was it resolved?

---

## References

- [Runtime SQL Migrations (ADR-003)](./003-runtime-sql-migrations.md) — the boot-time DDL model this ADR modifies
- [Dynamic-Table Id Shape Alignment (ADR-016)](./016-dynamic-table-id-shape-alignment.md) — the prior cross-dialect alignment decision, same generator
- `docs/infrastructure/database/drizzle.md` § _Migration Immutability_ — the v0.12.0 upgrade-path incident
- `src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts` — the precedent shape for seeded-upgrade regression coverage
- `src/infrastructure/database/table-operations/column-generators.ts:146-185` — intrinsic emission (site 1)
- `src/infrastructure/database/sql/sql-type-mappings.ts:62-64` — declared emission (site 2)
- `src/infrastructure/database/schema-migration/migration-statements.ts:78-86` — backfill emission (site 3)
- `src/infrastructure/database/schema-migration/type-utils.ts:16-33, 60-98` — `normalizeDataType`, `generateAlterColumnTypeStatement`
- `src/infrastructure/database/schema-migration/column-detection.ts:98-128` — `filterModifiableFields`, `findTypeChanges` (declared fields only)
- `src/infrastructure/database/sql/dialect-ddl.ts:218` — `SQLITE_ISO_NOW`, the UTC-by-construction SQLite write
- `src/application/use-cases/tables/record-transformer.ts:52-67` — SQLite read-path normalisation
- `src/infrastructure/database/generators/trigger-generators.ts` — the `CURRENT_TIMESTAMP` trigger write path
- PostgreSQL: [Date/Time Types](https://www.postgresql.org/docs/current/datatype-datetime.html) — `timestamp` ↔ `timestamptz` cast semantics
- [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) D3 — what the operator decides, a one-time migration included, belongs in the environment, not the schema
