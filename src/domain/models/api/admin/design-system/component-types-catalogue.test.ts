/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  componentTypeCategorySchema,
  componentTypeListResponseSchema,
  componentTypeSummarySchema,
} from './component-types-catalogue'

const summary = {
  type: 'button',
  category: 'interactive',
  title: 'Interactive',
  // Required and never empty: every catalogued type has a line, and the
  // catalogue's own test refuses a missing, too-short or duplicated one.
  purpose: 'One action, stated as a verb. A link when href is set, a button otherwise.',
  variantCount: 7,
  sizeCount: 3,
  stateCount: 4,
  propCount: 12,
  pageCount: 3,
  drawable: true,
  specimenState: 'drawn',
  fixtureBacked: false,
}

describe('componentTypeSummarySchema — refusal state', () => {
  test('accepts a refused row carrying the catalogue’s own machine value', () => {
    expect(
      decodeSafe(componentTypeSummarySchema)({
        ...summary,
        drawable: false,
        specimenState: 'refused',
        refusalState: 'needs-data-source',
        refusalReason: 'Renders only over records this surface may not fetch.',
      }).success
    ).toBe(true)
  })

  test('refuses a state outside the catalogue vocabulary', () => {
    // The wire word is the code word: `SpecimenRefusal.state` publishes exactly
    // these three, and a prettier synonym would put a second name on one concept.
    expect(
      decodeSafe(componentTypeSummarySchema)({ ...summary, refusalState: 'excluded' }).success
    ).toBe(false)
  })

  test('accepts a DRAWN row with no refusal state at all', () => {
    expect(decodeSafe(componentTypeSummarySchema)(summary)).toHaveProperty('success', true)
    expect(summary).not.toHaveProperty('refusalState')
  })
})

describe('componentTypeSummarySchema', () => {
  test('accepts a drawn type with no refusal reason', () => {
    expect(decodeSafe(componentTypeSummarySchema)(summary).success).toBe(true)
  })

  test('accepts a refused type carrying its own sentence', () => {
    // A refused type is LISTED, not hidden: its absence would read as "this
    // type does not exist", which is false and leaves the author nothing to
    // act on.
    expect(
      decodeSafe(componentTypeSummarySchema)({
        ...summary,
        type: 'form',
        category: 'data',
        title: 'Data',
        excludedReason: 'Renders a live submit control over the fields you declare on it.',
      }).success
    ).toBe(true)
  })

  test.each(['variantCount', 'sizeCount', 'stateCount', 'propCount', 'pageCount'])(
    'requires %s, so a card can say "only the axes this type has"',
    (key) => {
      const { [key]: _omitted, ...without } = summary as Record<string, unknown>
      expect(decodeSafe(componentTypeSummarySchema)(without).success).toBe(false)
      expect(decodeSafe(componentTypeSummarySchema)({ ...summary, [key]: 0 }).success).toBe(true)
    }
  )

  test('publishes the GATE and the printed VALUE separately', () => {
    // Not redundant: `drawable` is what `visibility.record` gates the card's
    // canvas on, and `specimenState` is the literal the wrapper stamps into
    // `data-design-specimen-state`. Deriving either from the other needs an
    // `if` no config page has.
    expect(
      decodeSafe(componentTypeSummarySchema)({
        ...summary,
        type: 'modal',
        drawable: false,
        specimenState: 'refused',
        refusalReason: 'Opens over the page it documents.',
      }).success
    ).toBe(true)
  })

  test('refuses a specimen state outside the two a card can draw', () => {
    expect(
      decodeSafe(componentTypeSummarySchema)({ ...summary, specimenState: 'pending' }).success
    ).toBe(false)
  })

  test('leaves the reason ABSENT for a drawn type', () => {
    // A card showing an empty reason reads as a rendering failure, so the field
    // is absent rather than empty — for a drawn type AND for a refused one the
    // catalogue has no sentence for.
    expect('refusalReason' in summary).toBe(false)
  })

  test('carries the counts FLAT, never grouped under an `axes` object', () => {
    // Mechanical, not stylistic: `$record.<field>` admits no dots, so
    // `$record.axes.variants` resolves `$record.axes` and leaves `.variants` as
    // literal text on the page. A nested group is a shape no config page can
    // read.
    const { variantCount, sizeCount, stateCount, ...rest } = summary
    expect(
      decodeSafe(componentTypeSummarySchema)({
        ...rest,
        axes: { variants: variantCount, sizes: sizeCount, states: stateCount },
      }).success
    ).toBe(false)
  })

  test('refuses an unknown key', () => {
    // The closed object is the confidentiality bound, not tidiness: an
    // implementer must not be able to smuggle an extra field into a response
    // that is meant to carry only schema facts.
    expect(decodeSafe(componentTypeSummarySchema)({ ...summary, tableRows: 42 }).success).toBe(
      false
    )
  })

  test('refuses a row carrying an href — the per-type page it named is gone', () => {
    expect(
      decodeSafe(componentTypeSummarySchema)({ ...summary, href: '/design-system/ui-kit/button' })
        .success
    ).toBe(false)
  })
})

const categories = [{ slug: 'interactive', title: 'Interactive', count: 1 }]

describe('componentTypeCategorySchema', () => {
  test('accepts a category with its heading and count', () => {
    expect(
      decodeSafe(componentTypeCategorySchema)({
        slug: 'form-controls',
        title: 'Form controls',
        count: 9,
      }).success
    ).toBe(true)
  })

  test('refuses a fractional count', () => {
    expect(
      decodeSafe(componentTypeCategorySchema)({ slug: 'data', title: 'Data', count: 1.5 }).success
    ).toBe(false)
  })
})

describe('componentTypeListResponseSchema', () => {
  test('refuses a listing with no categories', () => {
    // The kit index draws a category nav from these; an absent key would make
    // every consumer re-derive a number the registry already knows.
    expect(
      decodeSafe(componentTypeListResponseSchema)({ items: [summary], total: 1 }).success
    ).toBe(false)
  })

  test('accepts the shared rows envelope', () => {
    // `{ items, total }` is what `SystemSourceSchema` binds with no extra
    // declaration — `rowsKey` already defaults to `items`.
    expect(
      decodeSafe(componentTypeListResponseSchema)({
        items: [summary],
        total: 1,
        categories,
        categoryCounts: { interactive: 1 },
      }).success
    ).toBe(true)
  })

  test('accepts an empty catalogue without inventing rows', () => {
    expect(
      decodeSafe(componentTypeListResponseSchema)({
        items: [],
        total: 0,
        categories: [],
        categoryCounts: {},
      }).success
    ).toBe(true)
  })

  test('refuses a fractional total', () => {
    expect(
      decodeSafe(componentTypeListResponseSchema)({ items: [summary], total: 1.5, categories })
        .success
    ).toBe(false)
  })
})

describe('componentTypeSummarySchema — fixture provenance', () => {
  const summaryRow = { ...summary, fixtureBacked: false }

  test('accepts a data-bound row marked fixture-backed', () => {
    expect(
      decodeSafe(componentTypeSummarySchema)({
        ...summaryRow,
        type: 'table',
        fixtureBacked: true,
      }).success
    ).toBe(true)
  })

  test('refuses a row omitting the mark', () => {
    // `false` is an ANSWER for the types that read no rows. A `visibility.record`
    // predicate over an absent field does not fire, so an omitted key would make
    // the provenance mark silently never appear — which looks exactly like a
    // correct render of a type that has no rows.
    const { fixtureBacked: _dropped, ...withoutMark } = summaryRow
    expect(decodeSafe(componentTypeSummarySchema)(withoutMark).success).toBe(false)
  })

  test('refuses the provenance published as its stamped string', () => {
    // The gate is a BOOLEAN and the stamped value is a constant. Publishing
    // `'platform'` as data would be publishing a literal the page already knows.
    expect(
      decodeSafe(componentTypeSummarySchema)({ ...summaryRow, fixtureBacked: 'platform' }).success
    ).toBe(false)
  })
})
