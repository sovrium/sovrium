/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { flatTokensResponseSchema } from './component-types'
import {
  designTokenFacetResponseSchema,
  designTokenQuerySchema,
  designTokenSummarySchema,
} from './facets-tokens'

// ---------------------------------------------------------------------------
// Tokens, by group, with counts
// ---------------------------------------------------------------------------

const tokenRow = {
  path: 'color.background',
  value: '#ffffff',
  inherited: true,
  overridden: false,
  locked: false,
}

const summary = { total: 12, inherited: 8, overridden: 4, locked: 0, darkDeclared: true }

/**
 * The same token as the CONSOLE reads it — the published row plus its leaf.
 *
 * Separate from {@link tokenRow} because `?flat=1` projects the exported
 * DOCUMENT and this projects a page: a consumer diffing two exports must not
 * see a key appear that says nothing about the design system.
 */
const facetTokenRow = { ...tokenRow, leaf: 'background', darkContrastLevel: 'unmeasured' }

describe('designTokenSummarySchema', () => {
  test('accepts the three counts and the total', () => {
    expect(decodeSafe(designTokenSummarySchema)(summary).success).toBe(true)
  })

  test('accepts a locked count of zero — the measured state of every published group', () => {
    // Every token group has an authoring position today, so `locked` is 0 for
    // the whole document. That is a fact rather than a stub, and the counter is
    // what will notice the day a group loses its position.
    expect(decodeSafe(designTokenSummarySchema)({ ...summary, locked: 0 }).success).toBe(true)
  })

  test('refuses a fractional count', () => {
    expect(decodeSafe(designTokenSummarySchema)({ ...summary, inherited: 8.5 }).success).toBe(false)
  })

  test('refuses an unknown key', () => {
    expect(decodeSafe(designTokenSummarySchema)({ ...summary, ratio: 0.33 }).success).toBe(false)
  })
})

describe('designTokenQuerySchema', () => {
  test('accepts an absent group — the whole system, which is what the counters mean', () => {
    expect(decodeSafe(designTokenQuerySchema)({}).success).toBe(true)
  })

  test('accepts one group', () => {
    expect(decodeSafe(designTokenQuerySchema)({ group: 'easing' }).success).toBe(true)
  })

  test('accepts a group the document does not publish', () => {
    // Deliberately NOT a validation error: an unknown group answers with zero
    // rows, because a refusal here would let a caller enumerate which groups
    // exist by probing the query.
    expect(decodeSafe(designTokenQuerySchema)({ group: 'elevation' }).success).toBe(true)
  })

  test('accepts a group key present but undefined', () => {
    // Hono drops an undeclared query param, so an unsupplied filter arrives as
    // a PRESENT `undefined` on the allow-list object the route assembles.
    expect(decodeSafe(designTokenQuerySchema)({ group: undefined }).success).toBe(true)
  })
})

describe('designTokenFacetResponseSchema', () => {
  test('accepts a code row naming the colour token its syntax role is painted with', () => {
    // A `code.*` row's `value` is the alias the document carries, which a page
    // cannot resolve, so the row publishes the token it names as a path.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [
          {
            path: 'code.keyword',
            value: '{color.clay}',
            inherited: false,
            overridden: true,
            locked: false,
            leaf: 'keyword',
            token: 'color.clay',
            hex: '#8A2F12',
            darkHex: '#F2A37F',
            contrastLevel: 'AA',
            darkContrastLevel: 'AAA',
          },
        ],
        total: 1,
        summary: { total: 1, inherited: 0, overridden: 1, locked: 0, darkDeclared: true },
        discarded: [],
      }).success
    ).toBe(true)
  })

  test('accepts a colour row carrying its dark counterpart', () => {
    // `theme.darkColors` has no home in the DTCG tree, so a swatch printing the
    // value it PAINTS has no way to know what it paints under `?scheme=dark`
    // unless the counterpart rides on the same row.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [{ ...facetTokenRow, dark: '#0b0b0c' }],
        total: 1,
        summary: { total: 1, inherited: 1, overridden: 0, locked: 0, darkDeclared: false },
        discarded: [],
      }).success
    ).toBe(true)
  })

  test('accepts a row with no dark counterpart — absent, never a copy of `value`', () => {
    // "The same in both schemes" and "no dark scheme was ever chosen" are
    // different facts, and echoing `value` into `dark` would erase the second.
    expect('dark' in tokenRow).toBe(false)
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [facetTokenRow],
        total: 1,
        summary,
        discarded: [],
      }).success
    ).toBe(true)
  })

  test('accepts a shadow row — the one group `?flat=1` cannot carry', () => {
    // The elevation ramp lives under `$extensions.shadows`, and the document
    // projection skips every `$`-prefixed member. Foundations draws elevation as
    // a family beside spacing and radius, so the facet read carries it.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [
          {
            path: 'shadow.md',
            leaf: 'md',
            value: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            inherited: false,
            overridden: true,
            locked: false,
            // A shadow has no dark grade either, and says so rather than
            // omitting the gate — see `facetTokenRow`.
            darkContrastLevel: 'unmeasured',
          },
        ],
        total: 1,
        summary: { total: 1, inherited: 0, overridden: 1, locked: 0, darkDeclared: false },
        discarded: [],
      }).success
    ).toBe(true)
  })

  test('requires the leaf a page spells, and keeps it OFF the `?flat=1` row', () => {
    // Two audiences, two rows. The console needs `…-swatch-$record.leaf` to be
    // spellable; the export contract must not gain a key that says nothing
    // about the design system, and a consumer diffing two exports would see it.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({ items: [tokenRow], total: 1, summary }).success
    ).toBe(false)
    expect(decodeSafe(flatTokensResponseSchema)({ items: [facetTokenRow], total: 1 }).success).toBe(
      false
    )
    expect(decodeSafe(flatTokensResponseSchema)({ items: [tokenRow], total: 1 }).success).toBe(true)
  })

  test('accepts rows plus the summary the headline binds', () => {
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [facetTokenRow],
        total: 1,
        summary,
        discarded: [],
      }).success
    ).toBe(true)
  })

  test('carries the colour projection a page cannot compute, and only on a colour row', () => {
    // A hex conversion is an Oklab matrix multiply and a contrast ratio is a
    // luminance computation; a config page has no arithmetic for either.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [
          {
            ...facetTokenRow,
            hex: '#FAFAFA',
            gamut: 'srgb',
            contrastAgainst: 'background',
            contrastRatio: 17.4,
            contrastLevel: 'AA',
          },
        ],
        total: 1,
        summary,
        discarded: [],
      }).success
    ).toBe(true)

    // Every one of them is optional, because a spacing row has none of them —
    // and a hex invented for one would print where a reader expects a measure.
    // `darkContrastLevel` is the one exception and rides on `facetTokenRow`:
    // it is a GATE rather than a value, so a row that omitted it would be one
    // `visibility.record` cannot test — there is no presence operator.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [{ ...facetTokenRow, path: 'spacing.gap', leaf: 'gap', value: '8px' }],
        total: 1,
        summary,
        discarded: [],
      }).success
    ).toBe(true)
  })

  test('refuses a contrast RATIO published as its rendered string', () => {
    // The ratio is a fact and the page composes the `:1` beside it. A
    // pre-rendered `17.40:1` would freeze a two-decimal formatting choice into a
    // published contract.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [{ ...facetTokenRow, contrastRatio: '17.40:1' }],
        total: 1,
        summary,
        discarded: [],
      }).success
    ).toBe(false)
  })

  test('refuses a contrast level outside the WCAG vocabulary', () => {
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [{ ...facetTokenRow, contrastLevel: 'pass' }],
        total: 1,
        summary,
        discarded: [],
      }).success
    ).toBe(false)
  })

  test('carries the discarded declarations as ROWS, each naming why it is not a token', () => {
    // The document publishes `unmappable` as a keyed OBJECT, which is not a row
    // set at all: a page binding it would be handed ONE record whose fields are
    // config paths.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [],
        total: 0,
        summary,
        discarded: [
          {
            kind: 'inert',
            path: 'design.typeScale.families.body.lineHeight',
            declared: '1.6',
            reason: 'No renderer reads it.',
          },
          { kind: 'unmappable', path: 'design.elevation.md', declared: '0 1px 2px #0002' },
        ],
      }).success
    ).toBe(true)
  })

  test('requires `discarded` — an absent array and an empty one are different facts', () => {
    const { discarded: _omitted, ...without } = {
      items: [],
      total: 0,
      summary,
      discarded: [],
    }
    expect(decodeSafe(designTokenFacetResponseSchema)(without).success).toBe(false)
  })

  test('accepts an empty answer for a group nobody declared', () => {
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [],
        total: 0,
        summary: { total: 0, inherited: 0, overridden: 0, locked: 0, darkDeclared: false },
        discarded: [],
      }).success
    ).toBe(true)
  })

  test('refuses a response with no summary', () => {
    // The summary is not optional: `kpi` binds `summary.overridden` through a
    // dotted `valuePath`, and a missing object resolves to a neutral tile that
    // looks like "no data" rather than like a broken contract.
    expect(
      decodeSafe(designTokenFacetResponseSchema)({ items: [tokenRow], total: 1 }).success
    ).toBe(false)
  })

  test('refuses an unknown key', () => {
    expect(
      decodeSafe(designTokenFacetResponseSchema)({
        items: [tokenRow],
        total: 1,
        summary,
        cursor: 'next',
      }).success
    ).toBe(false)
  })
})

/** Decode one token row through the response that carries it. */
const decodeRow = (row: Readonly<Record<string, unknown>>) =>
  decodeSafe(designTokenFacetResponseSchema)({
    items: [row],
    total: 1,
    summary,
    discarded: [],
  }).success

describe('designTokenRowSchema: the dark half', () => {
  /** One colour row carrying a full dark measurement. */
  const darkMeasured = {
    ...facetTokenRow,
    path: 'color.text',
    leaf: 'text',
    value: '#1a1a1a',
    dark: '#f5f5f5',
    darkHex: '#F5F5F5',
    darkGamut: 'srgb',
    darkContrastAgainst: 'background',
    darkContrastRatio: 15.2,
    darkContrastLevel: 'AAA',
  }

  test('accepts a row measured in both schemes', () => {
    expect(decodeRow(darkMeasured)).toBe(true)
  })

  test('requires `darkContrastLevel` on every row, colour or not', () => {
    // It is the GATE, not a value: `visibility.record` carries nine value
    // comparisons and NO presence operator, so a row that omitted it would be
    // one the page cannot test. A dark badge would then keep printing a LIGHT
    // measurement with nothing saying so — the failure an admin design system
    // spec exists to pin.
    const { darkContrastLevel: _omitted, ...without } = darkMeasured
    expect(decodeRow(without)).toBe(false)
    const { darkContrastLevel: _dropped, ...spacing } = facetTokenRow
    expect(decodeRow({ ...spacing, path: 'spacing.gap', leaf: 'gap', value: '8px' })).toBe(false)
  })

  test('accepts `unmeasured`, which is the state the other three cannot express', () => {
    // An app declaring no `theme.darkColors` measures nothing in dark. Without
    // a value for that state the page has an absence to detect and no operator
    // to detect it with.
    const {
      darkHex: _h,
      darkGamut: _g,
      darkContrastAgainst: _a,
      darkContrastRatio: _r,
      ...unmeasured
    } = darkMeasured
    expect(decodeRow({ ...unmeasured, darkContrastLevel: 'unmeasured' })).toBe(true)
  })

  test('refuses a grade outside the four, in either half', () => {
    // The light half has three members and the dark half four. `unmeasured` is
    // deliberately NOT admitted on the light one: every row resolves a light
    // value, so a light measurement is always possible and an `unmeasured`
    // light grade would name a state that cannot occur.
    expect(decodeRow({ ...darkMeasured, darkContrastLevel: 'AAAA' })).toBe(false)
    expect(decodeRow({ ...darkMeasured, contrastLevel: 'unmeasured' })).toBe(false)
  })

  test('refuses a dark ratio published as its rendered string', () => {
    // The facts-not-strings rule, on `contrastRatio`'s terms: the number is the fact and the page
    // composes the `:1`.
    expect(decodeRow({ ...darkMeasured, darkContrastRatio: '15.20:1' })).toBe(false)
  })

  test('refuses a dark gamut outside the pair', () => {
    expect(decodeRow({ ...darkMeasured, darkGamut: 'p3' })).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Tokens — the typography half a Foundations ladder addresses
// ---------------------------------------------------------------------------

describe('designTokenRowSchema: the typography half', () => {
  /** One declared type-scale step, as the console reads it. */
  const step = {
    ...facetTokenRow,
    path: 'typography.h1',
    leaf: 'h1',
    value: 'fontFamily: Inter, sans-serif; fontSize: 2.75rem; fontWeight: 700; lineHeight: 1.1',
    fontSize: '2.75rem',
    lineHeight: 1.1,
  }

  test('accepts a step carrying both lifted members', () => {
    expect(decodeRow(step)).toBe(true)
  })

  test('accepts a step that declared a size and no leading', () => {
    // `design.typeScale.*.lineHeight` is optional, and a step naming only a size
    // takes its leading from the cascade. Fabricating a ratio to fill the gap
    // would document a declaration the author never made.
    const { lineHeight: _omitted, ...sizeOnly } = step
    expect(decodeRow(sizeOnly)).toBe(true)
  })

  test('accepts a row that is not typography at all, carrying neither', () => {
    // The common case: a colour or spacing token has no size and no leading, and
    // both members are absent rather than blank.
    expect(decodeRow(facetTokenRow)).toBe(true)
  })

  test('keeps the size a STRING, because the unit is half the fact', () => {
    // `2.75rem` and `44px` are different declarations. A number would drop the
    // unit and leave the console to guess one back.
    expect(decodeRow({ ...step, fontSize: 2.75 })).toBe(false)
  })

  test('keeps the leading a NUMBER, refusing a pre-rendered string', () => {
    // The facts-not-strings rule, on `contrastRatio`'s terms exactly: the ratio is the fact and the
    // page composes whatever it prints. `'1.1'` would freeze `String(1.1)`'s
    // formatting into a published contract.
    expect(decodeRow({ ...step, lineHeight: '1.1' })).toBe(false)
  })

  test('refuses a non-finite leading', () => {
    // `Schema.Finite` rather than `Schema.Number`: `Infinity` names no ratio a
    // renderer could apply, and JSON carries it as `null` anyway.
    expect(decodeRow({ ...step, lineHeight: Number.POSITIVE_INFINITY })).toBe(false)
  })
})
