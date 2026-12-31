/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The id-uniqueness drift checks `check-drift.ts` registers, kept in a sibling
 * on the `css-checks.ts` / `shadcn-checks.ts` precedent: the registry file is
 * frozen at its size ceiling, so a registration grows a sibling rather than
 * the registry.
 *
 * Parallel branches each take "the next id" off their own base, and a merge of
 * two such additions raises no conflict. These two checks run on every merge
 * (the router's per-merge `check-drift.ts`), so a collision fails on the merge
 * that introduced it, naming both places; `bun run scripts/dev/next-ids.ts` is
 * the allocation step that prevents it.
 *
 *   - Decision Id Drift: no `DEC-<id>` opens two headings of the ledger.
 *   - Spec Id Uniqueness: no spec id titles two tests under `specs/`.
 */

import { runDecisionIdDrift } from '../../drift/check-decision-ids'
import { runSpecIdUniqueness } from '../../drift/check-spec-id-uniqueness'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface IdDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const ID_DRIFT_CHECKS: readonly IdDriftCheck[] = [
  { ...driftGate('Decision Id Drift'), run: () => runDecisionIdDrift() },
  {
    ...driftGate('Spec Id Uniqueness'),
    run: () => runSpecIdUniqueness(),
  },
]
