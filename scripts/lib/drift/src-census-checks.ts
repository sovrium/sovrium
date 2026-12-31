/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The censuses over `src/` that `check-drift.ts` registers, kept in a sibling
 * on the `css-checks.ts` / `id-checks.ts` precedent: the registry file is
 * frozen at its size ceiling, so a registration grows a sibling rather than
 * the registry. Each walks the product tree for one kind of call or branch and
 * holds it to a reviewed list or a pairing rule.
 */

import { runAdmissionClassCensus } from '../../drift/check-admission-class-census'
import { runCanonicalJsonDefinition } from '../../drift/check-canonical-json-definition'
import { runConfigWriteHttpIsolation } from '../../drift/check-config-write-http-isolation'
import { runDatabaseProxyCensus } from '../../drift/check-database-proxy-census'
import { runDeadSchemaOptions } from '../../drift/check-dead-schema-options'
import { runErrorEnvelopeDrift } from '../../drift/check-error-envelope-drift'
import { runInfrastructureKeyCensus } from '../../drift/check-infrastructure-key-census'
import { runKernelDuplicateNames } from '../../drift/check-kernel-duplicate-names'
import { runNoAuthDoorCensus } from '../../drift/check-no-auth-door-census'
import { runNodeEnvCensus } from '../../drift/check-node-env-census'
import { runOrganizationDoorCensus } from '../../drift/check-organization-door-census'
import { runPageReadWidthCensus } from '../../drift/check-page-read-width-census'
import { runRecordForgetPairs } from '../../drift/check-record-forget-pairs'
import { runRowLevelDoorCensus } from '../../drift/check-row-level-door-census'
import { runShareDoorCensus } from '../../drift/check-share-door-census'
import { runSqlReadShape } from '../../drift/check-sql-read-shape'
import { runTemplateAssetReferences } from '../../drift/check-template-asset-references'
import { runTemplateFileLayout } from '../../drift/check-template-file-layout'
import { runTypeOnlyAllowances } from '../../drift/check-type-only-allowances'
import { runWriteReceiptCoverage } from '../../drift/check-write-receipt-coverage'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface SrcCensusDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const SRC_CENSUS_DRIFT_CHECKS: readonly SrcCensusDriftCheck[] = [
  // Every module under `src/` importing a shared row-level gate is a row of
  // `specs/tables/permissions/row-level-doors.ts`, and each `matrix` row's
  // criterion opens a step of the door matrix spec. A new door that answers
  // records requests is red until the matrix drives it or a `deferred` row
  // says why not. Generic over `ROW_LEVEL_GATES`. ENFORCING, no ignore list.
  {
    ...driftGate('Row-Level Door Census'),
    run: () => runRowLevelDoorCensus(),
  },
  // Every declared route under `/api/tables/:tableId`, or holding `:recordId`,
  // is one row of `specs/tables/permissions/share-doors.ts`, read off a real
  // boot's route table. ENFORCING against a drain-only baseline.
  {
    ...driftGate('Share Door Census'),
    run: () => runShareDoorCensus(),
  },
  // Every route a real boot declares (a bare app and a full one) falls in a
  // row of the admission class table, and every row classes a route.
  // ENFORCING against a drain-only baseline.
  {
    ...driftGate('Admission Class Census'),
    run: () => runAdmissionClassCensus(),
  },
  // Every branch on an app lacking `auth` is a reviewed allowlist row (ENFORCING).
  {
    ...driftGate('No-Auth Door Census'),
    run: () => runNoAuthDoorCensus(),
  },
  // Every engine table of either database says how it is held to one customer
  // organisation, and every route of the organization plugin what tenant mode
  // does with it (ADR-185). The statement doors join it with the builder. ENFORCING.
  {
    ...driftGate('Organization Door Census'),
    run: () => runOrganizationDoorCensus(),
  },
  // Every NODE_ENV read under `src/` is a reviewed allow-list row (ENFORCING).
  { ...driftGate('NODE_ENV Census'), run: () => runNodeEnvCensus() },
  { ...driftGate('Config Write HTTP Isolation'), run: () => runConfigWriteHttpIsolation() },
  // No name is declared and exported by two kernel topics (ADR-072, one helper
  // per concern). ENFORCING against a drain-only baseline.
  { ...driftGate('Kernel Duplicate Names'), run: () => runKernelDuplicateNames() },
  // `src/` defines `canonicalJson` once, in `kernel/format/canonical-json.ts`
  // (ADR-072, F5). ENFORCING against a drain-only baseline of the copies.
  {
    ...driftGate('Canonical JSON Single Definition'),
    run: () => runCanonicalJsonDefinition(),
  },
  // A boundaries allowance whose comment says "type-only" sits under
  // `dependency: { kind: 'type' }`. ENFORCING, no baseline.
  { ...driftGate('Type-Only Allowance Truth'), run: () => runTypeOnlyAllowances() },
  // The `db` forwarder and `isSqliteRuntime` outside the database layer (REPORT-ONLY).
  {
    ...driftGate('Database Proxy Census'),
    run: () => runDatabaseProxyCensus(),
  },
  // A function forgetting the AI field statuses of deleted records also forgets
  // their translations (forgetAiComputeStatuses → forgetRecordTranslations,
  // forgetTableAiComputeStatuses → forgetTableTranslations). ENFORCING, no baseline.
  {
    ...driftGate('Record Forget Pairs'),
    run: () => runRecordForgetPairs(),
  },
  // Every code the API's error sanitizer answers is a literal of the published
  // error envelope (errorResponseSchema.code) and of ApiErrorCode. ENFORCING
  // against a drain-only list of undeclared codes.
  {
    ...driftGate('Error Envelope Drift'),
    run: () => runErrorEnvelopeDrift(),
  },
  // Every AppSchema option whose NAME says it tunes the engine (a timer, a
  // cache, a resource hint, an index, a model, a data-loading mechanic) is a
  // reasoned `business` or `pending-removal` row of
  // `scripts/baselines/infrastructure-key-allowlist.json`. ENFORCING.
  {
    ...driftGate('Infrastructure Key Census'),
    run: () => runInfrastructureKeyCensus(),
  },
  // Compound AppSchema option names that no engine file under `src/` names.
  // ENFORCING (ADR-039 D2r): an unread option must be pinned in `PINNED_UNREAD`
  // with a reason, and a stale pin fails.
  {
    ...driftGate('Dead Option Census'),
    run: () => runDeadSchemaOptions(),
  },
  // Every write operation of the API reference (DEC-1665 point 2) declares
  // the mutation id header parameter and the `X-Sovrium-Wrote` response
  // header (ADR-068 A1). ENFORCING;
  // throws on its floor and its canaries.
  {
    ...driftGate('Write Receipt Coverage'),
    run: () => runWriteReceiptCoverage(),
  },
  // The SQL the engine generates for a table's view, compiled on both dialects
  // from the templates and a fixture, reads no related view outside a named
  // fallback and joins each relationship once (SC6.1, SC6.3). ENFORCING; the
  // fallbacks are reasoned rows of `scripts/baselines/sql-read-shape-fallbacks.json`.
  { ...driftGate('SQL Read Shape'), run: () => runSqlReadShape() },
  // Every member of the page reader (`DataSourceDb`) takes its place in the
  // page request's one read width (`READS_IN_TURN`) or is a reasoned row of
  // the check's NOT_IN_TURN (SC2.4, DL3.4). ENFORCING, no baseline.
  { ...driftGate('Page Read Width Census'), run: () => runPageReadWidthCensus() },
  // Every root-relative asset path a demo template's config names is a file of
  // its public/ folder (an agent's knowledge path: its app root) AND a key of
  // the embedded template manifest, or a path the engine serves itself. An
  // ignored video once played in `sovrium dev` and 404ed installed. ENFORCING.
  {
    ...driftGate('Template Asset References'),
    run: () => runTemplateAssetReferences(),
  },
  // Every part of every shipped template is in the file the one project layout
  // gives it (ADR-273 D1). The keys and the places are imported from
  // `app-file-layout.ts`, so a key that gains a file there turns red here on the
  // templates not yet moved. ENFORCING against a drain-only baseline.
  { ...driftGate('Template File Layout'), run: () => runTemplateFileLayout() },
]
