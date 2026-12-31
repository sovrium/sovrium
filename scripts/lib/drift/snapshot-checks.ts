/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The E2E snapshot-baseline drift checks `check-drift.ts` registers, kept in a
 * sibling on the `css-checks.ts` / `shadcn-checks.ts` precedent: the registry
 * file is frozen at its size ceiling, so a registration grows a sibling rather
 * than the registry.
 *
 * Both hold the committed Linux baselines under `specs/**\/__snapshots__/`
 * that only `update-snapshots.yml` mints (`.claude/rules/e2e-snapshots.md`):
 *
 *   - Snapshot Zero Bytes: no baseline is an EMPTY file (Playwright reads an
 *     empty file as the expected value, not as "missing").
 *   - Snapshot Baselines Present: every baseline a gated `*baselines.spec.ts`
 *     will assert EXISTS, re-derived without a browser, so a catalogue type
 *     added after the last regeneration fails locally instead of on CI.
 */

import { runSnapshotBaselinesPresent } from '../../drift/check-snapshot-baselines-present'
import { runSnapshotZeroBytes } from '../../drift/check-snapshot-zero-bytes'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface SnapshotDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const SNAPSHOT_DRIFT_CHECKS: readonly SnapshotDriftCheck[] = [
  {
    ...driftGate('Snapshot Zero Bytes'),
    run: runSnapshotZeroBytes,
  },
  {
    ...driftGate('Snapshot Baselines Present'),
    run: runSnapshotBaselinesPresent,
  },
]
