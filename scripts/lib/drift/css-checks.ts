/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The CSS drift checks `check-drift.ts` registers, kept in a sibling on the
 * `shadcn-checks.ts` precedent: the registry file is frozen at its size
 * ceiling, so a registration grows a sibling rather than the registry.
 *
 * Two checks. CSS Island Hosts (ENFORCING) reads which `data-island` hosts each
 * component type draws back off the tree and fails when `ISLANDS_BY_TYPE` omits
 * one, since a forgotten host serves a page without that island's classes.
 *
 * The CSS Attribution Census, printed on every run: the CORE share of the
 * attributed candidate set and the default-design stylesheet an app of each
 * shape (none, text-only, hello-world, airtable) would be served, read off the
 * COMMITTED `generated-css-assets.generated.ts` that Generated Assets Drift
 * holds byte-equal to its generator. REPORT-ONLY because a share is a
 * measurement; what it THROWS on is a measurement that cannot be right — a
 * shape larger than the full set, a template declaring no known type, a group
 * count under the generator's own floor — since a census printing a wrong
 * number is worse than none.
 */

import { runCssAttributionCensus } from '../../drift/check-css-attribution-census'
import { runCssIslandHosts } from '../../drift/check-css-island-hosts'
import { driftGate } from './registry-names'
import type { DriftOutcome } from '../drift-types'

/** The shape `check-drift.ts` declares as `DriftCheck`, restated to avoid a cycle. */
export interface CssDriftCheck {
  readonly name: string
  readonly skipFlag: string
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

export const CSS_DRIFT_CHECKS: readonly CssDriftCheck[] = [
  {
    ...driftGate('CSS Attribution Census'),
    run: () => runCssAttributionCensus(),
  },
  {
    ...driftGate('CSS Island Hosts'),
    run: () => runCssIslandHosts(),
  },
]
