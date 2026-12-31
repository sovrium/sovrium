/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The drift checks over the test SUITES that `check-drift.ts` registers with
 * one spread, kept in a sibling on the `src-census-checks.ts` precedent: the
 * registry file is frozen at its size ceiling, so a registration grows a
 * sibling rather than the registry.
 *
 *   - The E2E snapshot-baseline checks (`snapshot-checks.ts`): Snapshot Zero
 *     Bytes and Snapshot Baselines Present.
 *   - Unit Wall-Clock Bounds: no `*.test.ts` under `src/` or `scripts/` asserts
 *     that work finished in under one second of wall time, held as a shrink-only
 *     per-file ratchet (`docs/architecture/testing-strategy/22-wall-clock-assertions.md`).
 *   - Domain Test Substance: every `*.test.ts(x)` under `src/domain/` asserts at
 *     least twice, held as a drain-only list of the thin files.
 *   - Cost Criteria Comparisons: no E2E criterion compares two read costs that
 *     may be memory hits (live with live, again with again), against a
 *     drain-only per-file baseline, and the cost-criteria trigger paths exist.
 */

import { runCostCriteria } from '../../drift/check-cost-criteria'
import { runDomainTestSubstance } from '../../drift/check-domain-test-substance'
import { runUnitWallClockBounds } from '../../drift/check-unit-wall-clock-bounds'
import { driftGate } from './registry-names'
import { SNAPSHOT_DRIFT_CHECKS } from './snapshot-checks'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface TestSuiteDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const TEST_SUITE_DRIFT_CHECKS: readonly TestSuiteDriftCheck[] = [
  ...SNAPSHOT_DRIFT_CHECKS,
  {
    ...driftGate('Unit Wall-Clock Bounds'),
    run: () => runUnitWallClockBounds(),
  },
  {
    ...driftGate('Domain Test Substance'),
    run: () => runDomainTestSubstance(),
  },
  { ...driftGate('Cost Criteria Comparisons'), run: () => runCostCriteria() },
]
