/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database family of the Global Drift Check registry: the dual-dialect migration
 * set, PostgreSQL-only DDL on the SQLite default, how configuration SQL reaches the
 * database, and which hand-written writes to user tables the change feed never hears
 * of, plus the page data plan's coverage of the schema's bindings (the read side of
 * data loading). Spread into `CHECKS` in `check-drift.ts` at this point of its order,
 * and `KNOWN_SKIP_FLAGS` reads the spread registry. A separate file keeps
 * `check-drift.ts` under its frozen length (File Size Ceilings); a new check of this
 * family is registered here.
 */

import { runChangeFeedWriteCoverage } from '../drift/check-change-feed-write-coverage'
import { runDataPlanCoverage } from '../drift/check-data-plan-coverage'
import { runEngineScriptImporters } from '../drift/check-engine-script-importers'
import { runMigrationSnapshotChain } from '../drift/check-migration-snapshot-chain'
import { runPostgresOnlyDdlGating } from '../drift/check-postgres-only-ddl-gating'
import { runReleasedMigrationImmutabilityAsync } from '../drift/check-released-migration-immutability'
import { runSqlLiteralMarkers } from '../drift/check-sql-literal-markers'
import { runSqliteCoverageDrift } from '../drift/check-sqlite-coverage-drift'
import { driftGate } from '../lib/drift/registry-names'
import type { DriftCheck } from './check-drift'

export const DATABASE_DRIFT_CHECKS: readonly DriftCheck[] = [
  {
    ...driftGate('SQLite Coverage Drift'),
    run: () => runSqliteCoverageDrift(),
  },
  // Adjacent to SQLite Coverage Drift on purpose: same subject (the dual-dialect
  // migration set), one axis over. That check asks whether both dialects cover
  // the same ground TODAY; this asks whether the part already SHIPPED is still
  // byte-identical to what shipped.
  //
  // It is the only check in this gate whose failure mode is invisible on the
  // machine that causes it. Drizzle's migrator applies by TIMESTAMP, not content
  // — it runs a journal entry iff the database's last applied `created_at`
  // predates that entry's `when`, and the stored content hash is NOT consulted —
  // so rewriting a released migration is perfectly green on a fresh install and
  // a hard `MigrationError` at boot for every existing one.
  //
  // It needs a release TAG to be visible, which a depth-1 CI checkout does not
  // fetch — .github/workflows/ci.yml fetches the newest one just before this
  // gate. An unreachable tag THROWS rather than passing; see its FLOOR 1.
  {
    ...driftGate('Released Migration Immutability'),
    run: () => runReleasedMigrationImmutabilityAsync(),
  },
  // The other half of the migration set: `migration.sql` is what the runtime
  // reads, `snapshot.json` is what `drizzle-kit generate` reads. A snapshot
  // chain with two heads boots fine and blocks every next generate ("Conflicting
  // migrations detected").
  {
    ...driftGate('Migration Snapshot Chain'),
    run: () => runMigrationSnapshotChain(),
  },
  // Adjacent to Released Migration Immutability on purpose: both guard the
  // DUAL-DIALECT contract, from opposite ends. That one freezes what already
  // shipped; this one stops PostgreSQL-only DDL (MATERIALIZED VIEW, CREATE
  // EXTENSION/SCHEMA, LANGUAGE plpgsql) reaching the SQLite default engine,
  // where it is a boot-time syntax error rather than a degraded result.
  //
  // Scope is deliberately the CREATE half only. The pairwise "every CREATE has
  // a matching DROP under the same guard" rule is not decidable syntactically —
  // the halves sit in different files behind different predicates — and the
  // audit's own finding was always the CREATE: a DROP is fed by a catalog query
  // that returns nothing on SQLite, so it is gated by accident and looks fine.
  {
    ...driftGate('Postgres-Only DDL Gating'),
    run: () => runPostgresOnlyDdlGating(),
  },
  // The one road that runs a multi-statement text whole on SQLite
  // (`execEngineScript`) is for engine-written scripts only: every importer is
  // one named entry, empty today. Configuration SQL runs through the
  // single-statement executor (DEC-1544 A2 point 5, A3 point 5).
  {
    ...driftGate('Engine Script Importers'),
    run: runEngineScriptImporters,
  },
  // S3: escaping and raw SQL text only in DDL generators; raw sites baselined.
  {
    ...driftGate('SQL Literal Markers'),
    run: runSqlLiteralMarkers,
  },
  // Census of hand-written SQL writes to user tables that move no write
  // generation (announced, moving it, behind a covering module, covered by a
  // caller across a port, or exempt with a reason), of publishers that do not
  // bump, and of writes to a variable target no review row names. ENFORCING
  // (its `ENFORCING` constant), the gate the read-set cache
  // waits on (ADR-070 D10). Fails in every mode on its floors, its canaries and
  // a stale exception, review or wrapper-module row.
  {
    ...driftGate('Change Feed Write Coverage'),
    run: runChangeFeedWriteCoverage,
  },
  // ADR-067 D2 and D3, ENFORCING: every data-bearing component type and binding
  // kind of the schema is classified in the page data plan's coverage manifest;
  // a planned one has a compiler case and a unit in the page's read bound, a
  // not-planned one names its home; `sovrium/no-loopback-read-in-render` stays
  // at `error` with no suppression. Throws on its canaries and corpus floors.
  {
    ...driftGate('Data Plan Coverage'),
    run: () => runDataPlanCoverage(),
  },
]
