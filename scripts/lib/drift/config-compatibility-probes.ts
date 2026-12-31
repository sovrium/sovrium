/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The probe table `Config Compatibility`
 * (`scripts/drift/check-config-compatibility.ts`) runs: one entry per upgrade-guide
 * row, holding the config that row's removed key made valid and the same config
 * with the key, which the current binary must refuse. The rows live in one module
 * per area under `config-compatibility-probes/`, so two removals in different areas
 * never edit the same file; this file only assembles them. The shapes and the
 * placers are in `config-compatibility-probes/shapes.ts`.
 *
 * ## Adding a probe row
 *
 *   1. Write the guide row first: `Removed | Replace with` under the release's
 *      `## Upgrading from <x.y>` section of the release's own page,
 *      `src/docs/guides/upgrade-<x>-<y>[-<theme>].md` (every `upgrade-*.md` is read).
 *   2. In the area module (`config-compatibility-probes/<area>.ts`), append
 *      `['<the row's left cell, verbatim>', [<probe>]]`, the probe built with one
 *      constructor of `shapes.ts`: `componentKey(TABLE, { sortable: true })`,
 *      `topLevelKey(valid, refused)`, `nestedKey('app', base, ['a', 'b'], value)`
 *      or `retiredValue(base, ['a', 'b'], accepted, retired)`. One probe per key
 *      when the row lists several.
 *   3. Run `bun run scripts/drift/check-config-compatibility.ts`: the refused side
 *      must be refused citing a backticked token of the row's `Replace with`
 *      cell, the control must validate. Commit the probe as `chore(drift):`.
 *
 * A probe written before the change that removes its key goes in
 * `config-compatibility-probes/pending.ts` instead: the gate expects its key
 * still accepted until the guide row exists, then runs it like any other.
 *
 * The gate fails on a row with no probe, on a probe with no row, and on a left
 * cell repeated across the window; {@link PROBES} also throws at load on a left
 * cell two area modules both claim.
 */

import { AI_PROBES } from './config-compatibility-probes/ai'
import { ANALYTICS_PROBES } from './config-compatibility-probes/analytics'
import { AUTH_PROBES } from './config-compatibility-probes/auth'
import { AUTOMATIONS_PROBES } from './config-compatibility-probes/automations'
import { CONNECTIONS_PROBES } from './config-compatibility-probes/connections'
import { DATA_SOURCE_PROBES } from './config-compatibility-probes/data-source'
import { DESIGN_PROBES } from './config-compatibility-probes/design'
import { FORMS_PROBES } from './config-compatibility-probes/forms'
import { LANGUAGES_PROBES } from './config-compatibility-probes/languages'
import { META_PROBES } from './config-compatibility-probes/meta'
import { PAGES_PROBES } from './config-compatibility-probes/pages'
import { PENDING_PROBES as PENDING_ENTRIES } from './config-compatibility-probes/pending'
import { TABLES_PROBES } from './config-compatibility-probes/tables'
import type { Probe, ProbeEntry } from './config-compatibility-probes/shapes'

/** Every area's rows, in one map; a left cell claimed twice is a load-time error. */
export const assembleProbes = (
  areas: readonly (readonly ProbeEntry[])[]
): ReadonlyMap<string, readonly Probe[]> => {
  const entries = areas.flat()
  const seen = new Set<string>()
  for (const [row] of entries) {
    if (seen.has(row)) {
      throw new Error(
        `config-compatibility-probes: the guide row ${row} has probes in two area modules; ` +
          'keep it in the one area that owns the removed key.'
      )
    }
    seen.add(row)
  }
  return new Map(entries)
}

/**
 * One entry per removed-key row in the probed window — every upgrade section
 * from the oldest frozen release on — keyed by the row's left cell verbatim.
 * A new release's rows ADD entries; earlier releases' entries stay for as long
 * as a frozen corpus that predates them is held.
 */
export const PROBES: ReadonlyMap<string, readonly Probe[]> = assembleProbes([
  PAGES_PROBES,
  FORMS_PROBES,
  AUTOMATIONS_PROBES,
  DESIGN_PROBES,
  DATA_SOURCE_PROBES,
  TABLES_PROBES,
  AUTH_PROBES,
  ANALYTICS_PROBES,
  AI_PROBES,
  CONNECTIONS_PROBES,
  LANGUAGES_PROBES,
  META_PROBES,
])

/**
 * Probes written ahead of the change that removes their key and writes their
 * guide row (`config-compatibility-probes/pending.ts`). Kept apart from
 * {@link PROBES} so a probe with no row yet is not an orphan: while its row is
 * missing the check expects its key still ACCEPTED and reports it pending. A
 * left cell in both tables is a load-time error.
 */
export const PENDING_PROBES: ReadonlyMap<string, readonly Probe[]> = (() => {
  assembleProbes([[...PROBES], PENDING_ENTRIES])
  return assembleProbes([PENDING_ENTRIES])
})()

/** The probes that run for one guide row: its own, or a pending one its row has now matched. */
export const probesForRow = (row: string): readonly Probe[] | undefined =>
  PROBES.get(row) ?? PENDING_PROBES.get(row)
