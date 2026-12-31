/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogSpecimenIsFixtureBacked, catalogSpecimenWrapperProps } from './provenance'

describe('catalogSpecimenWrapperProps', () => {
  test('publishes the provenance marker a fixture-backed specimen declares', () => {
    // The claim the seven data types make is a CONFIDENTIALITY claim — these
    // rows are the platform's own fixture and never an operator table — so it
    // has to be readable off the specimen rather than restated beside it.
    expect(catalogSpecimenWrapperProps('table')).toEqual({
      'data-design-fixture-source': 'platform',
    })
  })

  test('is EMPTY for a drawn type that reads no rows, and for an unknown name', () => {
    // Both silences matter and only the second is an absence. `button` draws
    // and declares nothing about rows; `not-a-type` is not in the catalogue at
    // all. A caller spreads the result unconditionally, so neither may be
    // `undefined`.
    expect(catalogSpecimenWrapperProps('button')).toEqual({})
    expect(catalogSpecimenWrapperProps('not-a-type')).toEqual({})
  })

  test('agrees with the boolean the catalogue publishes to a config page', () => {
    // Two readers of ONE fact: a page that inspects the wrapper, and a card
    // that cannot and is handed a boolean instead. They are derived from the
    // same entry, and this is what stops them drifting into two lists of seven
    // names that disagree.
    for (const type of ['table', 'button', 'form', 'not-a-type']) {
      expect(
        Object.keys(catalogSpecimenWrapperProps(type)).length > 0,
        `${type}: the wrapper attributes and the published boolean disagree`
      ).toBe(catalogSpecimenIsFixtureBacked(type))
    }
  })
})
