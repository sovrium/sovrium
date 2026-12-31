/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shadcn parity drift gates (ADR-045), as rows of the Global Drift Check
 * registry. `scripts/quality/check-drift.ts` spreads them into `CHECKS` right
 * after Vendored Snapshot Drift.
 *
 * They live in one list of their own because they are one set, and because
 * `check-drift.ts` sits at its file-size ceiling and may not grow.
 *
 * Each row's skip flag is forwarded from `bun run quality` like any other, and
 * documented in `docs/architecture/claude-md/quality-pipeline.md` (the
 * `check-drift.test.ts` containment test reads the registry, so a row here is
 * held to the same rule).
 */

import { runConsoleBlockParity } from '../../drift/check-console-block-parity'
import { runPartVocabulary } from '../../drift/check-part-vocabulary'
import { runPrimitivePayloadLedger } from '../../drift/check-primitive-payload-ledger'
import { runShadcnDependencyAllowList } from '../../drift/check-shadcn-dependency-allow-list'
import { runShadcnProvenance } from '../../drift/check-shadcn-provenance'
import { runShadcnReferenceDrift } from '../../drift/check-shadcn-reference-drift'
import { runShadcnRegistryDrift } from '../../drift/check-shadcn-registry-drift'
import { runShadcnTokenContract } from '../../drift/check-shadcn-token-contract'
import { runSupersededFiles } from '../../drift/check-superseded-files'
import { runVariantMechanism } from '../../drift/check-variant-mechanism'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface ShadcnDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const SHADCN_DRIFT_CHECKS: readonly ShadcnDriftCheck[] = [
  // Gate 1: every file adapted from shadcn/ui carries the MIT notice and a row.
  {
    ...driftGate('Shadcn Provenance'),
    run: () => runShadcnProvenance(),
  },
  // Gate 2: shadcn's variables under shadcn's names, in four modes. ENFORCING.
  {
    ...driftGate('Shadcn Token Contract'),
    run: () => runShadcnTokenContract(),
  },
  // Gate 3, lockfile half (the import half is no-restricted-imports).
  {
    ...driftGate('Shadcn Dependency Allow-List'),
    run: () => runShadcnDependencyAllowList(),
  },
  // Gate 4: per-library eager/lazy bytes. Loud skip while the table is empty.
  {
    ...driftGate('Primitive Payload Ledger'),
    run: () => runPrimitivePayloadLedger(),
  },
  // Gate 5: the public author vocabulary; enforcing on an empty retired set.
  {
    ...driftGate('Part Vocabulary'),
    run: () => runPartVocabulary(),
  },
  // Gate 6: superseded files and tokens leave by their deleteBy release.
  {
    ...driftGate('Superseded Files'),
    run: () => runSupersededFiles(),
  },
  // Gate 7: one variant mechanism. ENFORCING.
  {
    ...driftGate('Variant Mechanism'),
    run: () => runVariantMechanism(),
  },
  // Gate 8, on the Vendored Snapshot Drift model: the registry snapshot is a
  // pin outside `package.json`. Skips LOUDLY when the snapshot is absent.
  {
    ...driftGate('Shadcn Registry Drift'),
    run: () => runShadcnRegistryDrift(),
  },
  // Gate 9: each parity row's fragment line, purpose term, usage and blocks.
  // ENFORCING.
  {
    ...driftGate('Shadcn Reference Drift'),
    run: () => runShadcnReferenceDrift(),
  },
  // Gate 10: the console's held copies of library blocks.
  {
    ...driftGate('Console Block Parity'),
    run: () => runConsoleBlockParity(),
  },
]
