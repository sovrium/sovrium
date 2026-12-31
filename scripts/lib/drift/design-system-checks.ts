/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The design tooling's drift gates: the design-system bundle's (ADR-022 A11
 * and A12), the migration import's beside them (A14), and the vendored
 * Impeccable design skill's version pin, and the button anatomy read off
 * server-rendered pages (DEC-1310), as rows of the
 * Global Drift Check registry. `scripts/quality/check-drift.ts` spreads them
 * into `CHECKS` right after the shadcn parity gates.
 *
 * They live in a list of their own because `check-drift.ts` sits at its
 * file-size ceiling and may not grow.
 *
 * Each row's skip flag is forwarded from `bun run quality` like any other, and
 * documented in `docs/architecture/claude-md/quality-pipeline.md` (the
 * `check-drift.test.ts` containment test reads the registry, so a row here is
 * held to the same rule).
 */

import { runConsoleDesignReferenceDrift } from '../../drift/check-console-design-reference'
import { runDesignAdapterContractDrift } from '../../drift/check-design-adapter-contract-drift'
import { runFigmaPluginDrift } from '../../drift/check-figma-plugin-drift'
import { runImpeccableVersionDrift } from '../../drift/check-impeccable-version-drift'
import { runImportSourceContractDrift } from '../../drift/check-import-source-contract-drift'
import { runRenderedButtonAnatomy } from '../../drift/check-rendered-button-anatomy'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface DesignSystemDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const DESIGN_SYSTEM_DRIFT_CHECKS: readonly DesignSystemDriftCheck[] = [
  // The provider adapters' pinned contracts, held to each folder's manifest.json.
  {
    ...driftGate('Design Adapter Contract Drift'),
    run: () => runDesignAdapterContractDrift(),
  },
  // The migration import's vendor contracts (ADR-022 A14), the samples the fake vendor server
  // answers from, held to each folder's manifest.json and facts.md.
  {
    ...driftGate('Import Source Contract Drift'),
    run: () => runImportSourceContractDrift(),
  },
  // The Figma plugin, which reads one of those contracts, still type-checks against
  // the CLI's page-document contract and its pinned Plugin API typings.
  {
    ...driftGate('Figma Plugin Drift'),
    run: () => runFigmaPluginDrift(),
  },
  // REPORT-ONLY: the console's committed Claude Design reference (`src/admin/design/`)
  // against a fresh export of its config. Never fails — the folders are two-way synced
  // with claude.ai/design, so a pulled-in edit is legitimately ahead until imported.
  {
    ...driftGate('Console Design Reference Drift'),
    run: () => runConsoleDesignReferenceDrift(),
  },
  // The one vendored Impeccable skill copy runs the version package.json pins, on the
  // engine bun.lock installs, and no second copy exists.
  {
    ...driftGate('Impeccable Version Drift'),
    run: () => runImpeccableVersionDrift(),
  },
  // ENFORCING: every button-recipe element of every server-rendered reference-app and
  // template page carries data-slot="button" and the data-size its recipe draws, past
  // what `sovrium/button-recipe-anatomy` can see in one file.
  {
    ...driftGate('Rendered Button Anatomy'),
    run: () => runRenderedButtonAnatomy(),
  },
]
