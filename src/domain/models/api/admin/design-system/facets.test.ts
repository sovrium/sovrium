/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as facets from './facets'

/**
 * The composer's own contract: `facets.ts` re-exports every facet contract,
 * whatever sibling declares it.
 *
 * Each facet's decoding behaviour is tested beside the file that declares it
 * (`facets-tokens.test.ts` and its siblings). What CANNOT be tested there is
 * the seam this module exists for — `design-system/index.ts` re-exports
 * `./facets` with a wildcard, so a contract that stops reaching this module
 * stops reaching every route and use-case that names it, silently, with the
 * declaring sibling's own tests still green.
 *
 * The list is spelled out rather than derived: a derived list would rebuild
 * itself from whatever the module currently exports and could never fail.
 */
const REPUBLISHED = [
  'brandFacetResponseSchema',
  'brandMarkFactSchema',
  'brandMarkRenderingSchema',
  'designCoverageQuerySchema',
  'designCoverageResponseSchema',
  'designCoverageRowSchema',
  'designCoverageStateSchema',
  'designSystemExportFormatSchema',
  'designSystemExportRowSchema',
  'designSystemExportsResponseSchema',
  'designTokenFacetResponseSchema',
  'designTokenQuerySchema',
  'designTokenRowSchema',
  'designTokenSummarySchema',
  'designZoneRowSchema',
  'designZonesResponseSchema',
  'discardedDeclarationSchema',
  'guidanceKindSchema',
  'guidanceListResponseSchema',
  'guidanceQuerySchema',
  'guidanceRowSchema',
  'typeLadderResponseSchema',
  'typeLadderRowSchema',
  'usageKindSchema',
  'usagePropRowSchema',
  'usageQuerySchema',
  'usageResponseSchema',
  'usageRouteRowSchema',
  'usageRowSchema',
  'usageSubjectSchema',
] as const

describe('facets (the composer)', () => {
  for (const name of REPUBLISHED) {
    test(`re-exports ${name}`, () => {
      expect(facets).toHaveProperty(name)
    })
  }

  test('publishes exactly the declared surface — nothing added, nothing dropped', () => {
    expect(Object.keys(facets).sort()).toEqual([...REPUBLISHED].sort())
  })
})
