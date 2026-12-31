/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { brandFacetResponseSchema } from './facets-brand'

// ---------------------------------------------------------------------------
// The mark, as rows a page can draw
// ---------------------------------------------------------------------------

/** An app that declares both files, plus every geometry fact. */
const brand = {
  items: [
    {
      variant: 'light',
      src: '/logo.svg',
      configPath: 'design.logo.src',
      ground: 'background',
      alt: 'Sovrium',
    },
    {
      variant: 'dark',
      src: '/logo-dark.svg',
      configPath: 'design.logo.srcDark',
      ground: 'foreground',
      alt: 'Sovrium',
    },
  ],
  total: 2,
  declared: true,
  state: 'config',
  facts: [
    { key: 'alt', value: 'Sovrium', configPath: 'design.logo.alt', declared: true },
    {
      key: 'clearSpace',
      value: 'The height of the mark on every side.',
      configPath: 'design.logo.clearSpace',
      declared: true,
    },
    { key: 'minWidth', value: '96px', configPath: 'design.logo.minWidth', declared: true },
  ],
}

describe('brandFacetResponseSchema', () => {
  test('accepts a mark declared in both inks', () => {
    expect(decodeSafe(brandFacetResponseSchema)(brand).success).toBe(true)
  })

  test('accepts a mark declared in ONE ink — the common case', () => {
    // A fixed two-panel layout would draw an empty frame here, which is why the
    // renderings are rows rather than a pair of fields.
    expect(
      decodeSafe(brandFacetResponseSchema)({ ...brand, items: [brand.items[0]], total: 1 }).success
    ).toBe(true)
  })

  test('accepts the undeclared state, WITH the address that would declare it', () => {
    // Never a 404, and never a missing row: "declare design.logo.clearSpace" is
    // the actionable half of the empty state, and the page reads the address off
    // the row that has no value.
    expect(
      decodeSafe(brandFacetResponseSchema)({
        items: [],
        total: 0,
        declared: false,
        state: 'example',
        facts: brand.facts.map(({ key, configPath }) => ({ key, configPath, declared: false })),
      }).success
    ).toBe(true)
  })

  test('requires the address on every row, declared or not', () => {
    expect(
      decodeSafe(brandFacetResponseSchema)({
        ...brand,
        facts: [{ key: 'alt', declared: false }],
      }).success
    ).toBe(false)
  })

  test('requires the GATE beside the printed value — deriving one needs an `if`', () => {
    // `declared` is what a row template gates on and `value` is what it prints.
    // A page has no test for "is this string present", so dropping the boolean
    // would leave the undeclared rows rendering as blank lines.
    expect(
      decodeSafe(brandFacetResponseSchema)({
        ...brand,
        facts: [{ key: 'alt', value: 'Sovrium', configPath: 'design.logo.alt' }],
      }).success
    ).toBe(false)
  })

  test('refuses a fact key outside the three a mark declaration carries', () => {
    // Closed, for the reason every other literal set here is: an open key would
    // let a row arrive that no page has a home for, and it would render nowhere
    // with nothing saying why.
    expect(
      decodeSafe(brandFacetResponseSchema)({
        ...brand,
        facts: [
          {
            key: 'misuse',
            value: 'Never recolour it',
            configPath: 'design.logo.misuse',
            declared: true,
          },
        ],
      }).success
    ).toBe(false)
  })

  test('refuses a ground or a variant outside the published pair', () => {
    // The pairing is a FACT about the rendering: the dark file is only ever seen
    // on the inverse ground, so a third value would let a page document a
    // pairing that never ships.
    for (const patch of [{ ground: 'muted' }, { variant: 'mono' }]) {
      expect(
        decodeSafe(brandFacetResponseSchema)({
          ...brand,
          items: [{ ...brand.items[0], ...patch }],
          total: 1,
        }).success
      ).toBe(false)
    }
  })

  test('refuses a state outside the two the page can draw', () => {
    expect(decodeSafe(brandFacetResponseSchema)({ ...brand, state: 'inherited' }).success).toBe(
      false
    )
  })

  test('carries no misuse rules — those are SENTENCES, on the guidance facet', () => {
    // The split is the contract: geometry here, sentences there, so one page
    // filter reaches every declared sentence the app has.
    expect(
      decodeSafe(brandFacetResponseSchema)({
        ...brand,
        facts: { ...brand.facts, misuse: ['Never recolour it.'] },
      }).success
    ).toBe(false)
  })
})
