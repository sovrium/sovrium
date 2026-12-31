/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as componentTypes from './component-types'

/**
 * The composer's own contract: `component-types.ts` re-exports every
 * schema-introspection contract, whatever sibling declares it.
 *
 * Each contract's decoding behaviour is tested beside the file that declares
 * it (`component-types-catalogue.test.ts` and its siblings). What CANNOT be
 * tested there is the seam this module exists for — `design-system/index.ts`
 * re-exports `./component-types` with a wildcard, and `facets-tokens.ts`
 * reaches `flatTokenRowSchema` through this path, so a contract that stops
 * reaching this module stops reaching every consumer that names it, silently,
 * with the declaring sibling's own tests still green.
 *
 * The list is spelled out rather than derived: a derived list would rebuild
 * itself from whatever the module currently exports and could never fail.
 */
const REPUBLISHED = [
  'classProvenanceEntrySchema',
  'classProvenanceLayerSchema',
  'componentTypeAxisValueSchema',
  'componentTypeCategorySchema',
  'componentTypeCellSchema',
  'componentTypeDetailQuerySchema',
  'componentTypeDetailSchema',
  'componentTypeFieldSchema',
  'componentTypeListResponseSchema',
  'componentTypeOptionGroupSchema',
  'componentTypeOptionSchema',
  'componentTypeOptionsQuerySchema',
  'componentTypeOptionsResponseSchema',
  'componentTypeRefusalStateSchema',
  'componentTypeRouteSchema',
  'componentTypeSharedModuleSchema',
  'componentTypeSiblingSchema',
  'componentTypeStateSchema',
  'componentTypeStateScopeSchema',
  'componentTypeSummarySchema',
  'flatTokenRowSchema',
  'flatTokensResponseSchema',
] as const

describe('component-types (the composer)', () => {
  for (const name of REPUBLISHED) {
    test(`re-exports ${name}`, () => {
      expect(componentTypes).toHaveProperty(name)
    })
  }

  test('publishes exactly the declared surface — nothing added, nothing dropped', () => {
    expect(Object.keys(componentTypes).sort()).toEqual([...REPUBLISHED].sort())
  })
})
