/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  typeLadderResponseSchema,
  usageQuerySchema,
  usageResponseSchema,
  usageRowSchema,
} from './facets-usage'

// ---------------------------------------------------------------------------
// Where a component type is already written
// ---------------------------------------------------------------------------

const usageRow = {
  subject: 'type',
  name: 'button',
  // A button root is none of the four named kinds, so it groups as a section.
  kind: 'page-section',
  count: 3,
  routes: ['/', '/contact', '/pricing'],
  // Required on every row: it is the GATE a card reads to decide whether to
  // draw a specimen inline, and `visibility.record` has no presence operator.
  heavy: false,
}

describe('usageRowSchema', () => {
  test('accepts a type written on several routes', () => {
    expect(decodeSafe(usageRowSchema)(usageRow).success).toBe(true)
  })

  test('accepts a named template as its own subject, not merged with the types', () => {
    // Two questions that look like one: the per-type page asks about `button`,
    // the Components page asks about a `components[]` template. Same walk, same
    // exclusion rule, different key — so one contract with a discriminator
    // rather than two endpoints that could disagree about `props`.
    expect(
      decodeSafe(usageRowSchema)({
        subject: 'component',
        name: 'section-header',
        kind: 'page-section',
        count: 2,
        routes: ['/', '/pricing'],
        heavy: false,
        snippet: 'name: section-header\ntype: container',
      }).success
    ).toBe(true)
  })

  test('accepts a subject nobody writes, as a row rather than an absence', () => {
    // The card index draws a card per catalogued type either way, and an absent
    // row would make "unused" indistinguishable from "not a type".
    expect(
      decodeSafe(usageRowSchema)({
        subject: 'type',
        name: 'qr-code',
        kind: 'page-section',
        count: 0,
        routes: [],
        // `false` rather than absent, and rather than a filler: a component TYPE
        // has no template to be too tall, so `false` is the true answer to
        // "may this be drawn inline".
        heavy: false,
      }).success
    ).toBe(true)
  })

  test('refuses a subject outside the two questions asked', () => {
    expect(decodeSafe(usageRowSchema)({ ...usageRow, subject: 'page' }).success).toBe(false)
  })

  test('refuses a row that carries a count without the routes', () => {
    // The count is derivable from the list and the list is not derivable from
    // the count, so dropping the list is the lossy half.
    const { routes: _dropped, ...withoutRoutes } = usageRow
    expect(decodeSafe(usageRowSchema)(withoutRoutes).success).toBe(false)
  })

  test('refuses an unknown key', () => {
    expect(decodeSafe(usageRowSchema)({ ...usageRow, componentNames: ['cta'] }).success).toBe(false)
  })

  test('requires the derived kind on every row, from a closed vocabulary of five', () => {
    // The gallery writes one literal per group: a row of a sixth kind would be
    // drawn in no group, and a row with no kind in every group's gate at once.
    for (const kind of ['page-section', 'card', 'form', 'navigation', 'data-view']) {
      expect(decodeSafe(usageRowSchema)({ ...usageRow, kind }).success).toBe(true)
    }
    expect(decodeSafe(usageRowSchema)({ ...usageRow, kind: 'hero' }).success).toBe(false)
    const { kind: _dropped, ...withoutKind } = usageRow
    expect(decodeSafe(usageRowSchema)(withoutKind).success).toBe(false)
  })
})

describe('usageQuerySchema', () => {
  test('accepts an absent subject and name — every catalogued type in one walk', () => {
    expect(decodeSafe(usageQuerySchema)({}).success).toBe(true)
  })

  test('accepts a name the catalogue does not publish', () => {
    // Zero rows rather than a 404: the catalogue is what answers "does this
    // type exist", and duplicating that judgement here would give two endpoints
    // an opportunity to disagree.
    expect(decodeSafe(usageQuerySchema)({ name: 'not-a-type' }).success).toBe(true)
  })

  test('refuses a subject outside the two questions asked', () => {
    expect(decodeSafe(usageQuerySchema)({ subject: 'route' }).success).toBe(false)
  })
})

describe('usageResponseSchema', () => {
  const routeRows = usageRow.routes.map((route) => ({ subject: 'type', name: 'button', route }))
  /** The one row above is a page section; the other four kinds are empty. */
  const kindCounts = {
    pageSectionCount: 1,
    cardCount: 0,
    formCount: 0,
    navigationCount: 0,
    dataViewCount: 0,
  }
  const noKinds = { ...kindCounts, pageSectionCount: 0 }

  test('accepts the rows envelope', () => {
    expect(
      decodeSafe(usageResponseSchema)({ items: [usageRow], total: 1, routeRows, ...kindCounts })
        .success
    ).toBe(true)
  })

  test('accepts an app with no pages at all', () => {
    expect(
      decodeSafe(usageResponseSchema)({ items: [], total: 0, routeRows: [], ...noKinds }).success
    ).toBe(true)
  })

  test('requires `routeRows`, and accepts it EMPTY', () => {
    // Absent and empty are different facts: empty means nothing is written
    // anywhere, absent would mean the read forgot to answer. A page binding
    // `rowsKey: routeRows` cannot tell those apart, so only one may occur.
    const { routeRows: _omitted, ...without } = {
      items: [usageRow],
      total: 1,
      routeRows,
      ...kindCounts,
    }
    expect(decodeSafe(usageResponseSchema)(without).success).toBe(false)
  })

  test('refuses a route row that is a bare string', () => {
    // The whole reason this array exists beside `items[].routes`: `rowsKey` is
    // a flat `body[key]` lookup handing a template a RECORD, and `$record.`
    // names a field of one. Strings expand into fieldless rows.
    expect(
      decodeSafe(usageResponseSchema)({
        items: [usageRow],
        total: 1,
        routeRows: ['/about'],
        ...kindCounts,
      }).success
    ).toBe(false)
  })

  test('accepts the props rows of a template, and their absence', () => {
    const propRows = [
      { name: 'kpi-card', prop: 'label', type: 'text', sample: 'Projects delivered in 2026' },
      { name: 'kpi-card', prop: 'cta', type: 'button', sample: 'Open the report' },
    ]
    expect(
      decodeSafe(usageResponseSchema)({
        items: [usageRow],
        total: 1,
        routeRows,
        propRows,
        ...kindCounts,
      }).success
    ).toBe(true)
    expect(
      decodeSafe(usageResponseSchema)({ items: [usageRow], total: 1, routeRows, ...kindCounts })
        .success
    ).toBe(true)
  })

  test('refuses a props row with no sample', () => {
    // A sample is never empty and never absent: a variable no page supplies
    // samples as its own name. A row without one would print a blank cell.
    expect(
      decodeSafe(usageResponseSchema)({
        items: [usageRow],
        total: 1,
        routeRows,
        propRows: [{ name: 'kpi-card', prop: 'label', type: 'text' }],
        ...kindCounts,
      }).success
    ).toBe(false)
  })

  test('carries the join key back to `items` on every route row', () => {
    // Without `subject` and `name` a route row says a path and nothing about
    // whose path it is — and a page binding them at the top level has no other
    // way to tell one template's routes from another's.
    expect(
      decodeSafe(usageResponseSchema)({
        items: [usageRow],
        total: 1,
        routeRows: [{ route: '/about' }],
        ...kindCounts,
      }).success
    ).toBe(false)
  })
})

describe('usageResponseSchema — the per-kind counts a grouped gallery gates on', () => {
  const envelope = {
    items: [],
    total: 0,
    routeRows: [],
    pageSectionCount: 0,
    cardCount: 0,
    formCount: 0,
    navigationCount: 0,
    dataViewCount: 0,
  }

  test.each([
    'pageSectionCount',
    'cardCount',
    'formCount',
    'navigationCount',
    'dataViewCount',
  ] as const)('requires %s — an absent count would read as no group at all', (key) => {
    const { [key]: _dropped, ...without } = envelope
    expect(decodeSafe(usageResponseSchema)(without).success).toBe(false)
  })

  test('refuses a negative or fractional count', () => {
    expect(decodeSafe(usageResponseSchema)({ ...envelope, cardCount: -1 }).success).toBe(false)
    expect(decodeSafe(usageResponseSchema)({ ...envelope, formCount: 0.5 }).success).toBe(false)
  })
})

describe('typeLadderResponseSchema', () => {
  const ladder = {
    items: [{ step: 'xs', utility: 'text-xs', sizePx: 12, leadingPx: 16 }],
    total: 1,
  }

  test('accepts a step carrying its utility and both measurements', () => {
    expect(decodeSafe(typeLadderResponseSchema)(ladder).success).toBe(true)
  })

  test.each(['step', 'utility', 'sizePx', 'leadingPx'] as const)(
    'requires `%s` — the row is four facts and a page reads all four',
    (key) => {
      const { [key]: _omitted, ...without } = ladder.items[0] as Record<string, unknown>
      expect(decodeSafe(typeLadderResponseSchema)({ items: [without], total: 1 }).success).toBe(
        false
      )
    }
  )

  test('publishes the step SEPARATELY from the utility, not as a substring of it', () => {
    // A config page cannot split a string, so `text-2xl` and `2xl` are two
    // published facts. A row carrying only the utility would leave the
    // addressable attribute unwritable.
    expect(
      decodeSafe(typeLadderResponseSchema)({
        items: [{ step: '2xl', utility: 'text-2xl', sizePx: 24, leadingPx: 32 }],
        total: 1,
      }).success
    ).toBe(true)
  })

  test('refuses a size published as its rendered string', () => {
    // The facts-not-strings rule, on `contrastRatio`'s terms: the numbers are the facts and the
    // page composes the `/` between them from three sibling nodes.
    expect(
      decodeSafe(typeLadderResponseSchema)({
        items: [{ step: 'xs', utility: 'text-xs', sizePx: '12px', leadingPx: 16 }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('refuses an unknown key', () => {
    expect(
      decodeSafe(typeLadderResponseSchema)({
        items: [{ ...ladder.items[0], weight: 400 }],
        total: 1,
      }).success
    ).toBe(false)
  })
})
