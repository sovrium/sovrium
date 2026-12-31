/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  designCoverageQuerySchema,
  designCoverageResponseSchema,
  designCoverageRowSchema,
} from './facets-coverage'

// ---------------------------------------------------------------------------
// Coverage — which layers the operator actually declared
// ---------------------------------------------------------------------------

const coverageRow = {
  key: 'color-scheme',
  label: 'colours',
  declared: true,
  count: 12,
  configPath: 'design.colors',
  state: 'declared',
  // What the layer HOLDS, which the count beside it only measures. Computed per
  // layer from the running config; the empty string for a layer with nothing to
  // characterise, never absent.
  summary: '2 light · 1 dark',
}

describe('designCoverageRowSchema', () => {
  test('accepts a declared layer', () => {
    expect(decodeSafe(designCoverageRowSchema)(coverageRow).success).toBe(true)
  })

  test('accepts an inherited layer that still publishes entries', () => {
    // `count` and `declared` separate on exactly this case: twelve colours ship
    // whether or not anyone chose them, and a single number would make an
    // untouched palette read as a decision.
    expect(
      decodeSafe(designCoverageRowSchema)({
        ...coverageRow,
        declared: false,
        count: 12,
        state: 'inherited',
      }).success
    ).toBe(true)
  })

  test('accepts a layer with no inherited half that nobody declared', () => {
    expect(
      decodeSafe(designCoverageRowSchema)({
        key: 'type-scale',
        label: 'type-scale steps',
        declared: false,
        count: 0,
        configPath: 'design.typeScale',
        state: 'not-declared',
        // EMPTY, not absent. A layer nobody declared and the platform does not
        // supply has nothing to characterise, and a row template that had to
        // test for a missing key would print a placeholder instead.
        summary: '',
      }).success
    ).toBe(true)
  })

  test('refuses a state outside the closed vocabulary', () => {
    // The console renders this verbatim into `data-design-coverage-state`, so a
    // fourth value would reach the DOM as a selector nothing matches.
    expect(decodeSafe(designCoverageRowSchema)({ ...coverageRow, state: 'partial' }).success).toBe(
      false
    )
  })

  test('refuses a row with no state', () => {
    const { state: _dropped, ...withoutState } = coverageRow
    expect(decodeSafe(designCoverageRowSchema)(withoutState).success).toBe(false)
  })

  test('refuses a row with no config path', () => {
    // Published for every row, declared or not: a reader who wants to CHANGE a
    // declared layer needs the same address as one who wants to add it.
    const { configPath: _dropped, ...withoutPath } = coverageRow
    expect(decodeSafe(designCoverageRowSchema)(withoutPath).success).toBe(false)
  })

  test('refuses an unknown key', () => {
    expect(decodeSafe(designCoverageRowSchema)({ ...coverageRow, docsHref: '/docs' }).success).toBe(
      false
    )
  })
})

describe('designCoverageQuerySchema', () => {
  test('accepts an absent key — the whole ledger, which is what the page draws', () => {
    expect(decodeSafe(designCoverageQuerySchema)({}).success).toBe(true)
  })

  test('accepts a key the ledger does not name', () => {
    expect(decodeSafe(designCoverageQuerySchema)({ key: 'elevation' }).success).toBe(true)
  })
})

describe('designCoverageResponseSchema', () => {
  const coverageLedger = {
    items: [coverageRow],
    total: 1,
    declared: 1,
    inherited: 0,
    notDeclared: 0,
  }

  test('accepts the ledger with a tally per state', () => {
    expect(decodeSafe(designCoverageResponseSchema)(coverageLedger).success).toBe(true)
  })

  // One case per scalar: the headline binds each through its own dotted path, so
  // a response missing any one of them leaves a figure blank on the page rather
  // than failing visibly, and a rows envelope cannot count itself to recover it.
  for (const scalar of ['declared', 'inherited', 'notDeclared'] as const) {
    test(`refuses a ledger with no ${scalar} scalar`, () => {
      const { [scalar]: _dropped, ...withoutScalar } = coverageLedger
      expect(decodeSafe(designCoverageResponseSchema)(withoutScalar).success).toBe(false)
    })
  }
})
