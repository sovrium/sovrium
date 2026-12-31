/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '..'
import { DesignSchema } from '.'

const decodeDesign = Schema.decodeUnknownSync(DesignSchema)
const decodeApp = Schema.decodeUnknownSync(AppSchema, { onExcessProperty: 'error' })

/** A complete design system, exercising every key the contract names at once. */
const FULL_DESIGN = {
  colors: { primary: '#3b5bdb', 'primary-fg': '#ffffff', error: '#dc3545' },
  typeScale: { families: { body: { family: 'Inter' } } },
  principles: ['Restraint over ornament', 'Colour is spent on error, and nowhere else'],
  voice: {
    personality: ['warm', 'direct', 'never condescending'],
    pronoun: 'tu',
    prefer: ['Lead a CTA with its verb.'],
    avoid: ['No exclamation marks in product chrome.'],
    tone: {
      empty: 'Say what this is, then the one next action.',
      error: 'State the constraint, then offer two ways forward. Never accuse.',
      destructive: 'Name what is deleted, how many, and whether it is reversible.',
    },
  },
  colorRoles: {
    primary: { usage: 'Primary CTA fill only. Never body text.', pairsWith: 'primary-fg' },
    error: { usage: 'The only hue in the system.' },
  },
  density: {
    steps: {
      compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' },
      cozy: { rowY: '8px', controlH: '40px', buttonH: '32px', gap: '10px', text: '0.8125rem' },
      roomy: { rowY: '12px', controlH: '44px', buttonH: '36px', gap: '14px', text: '0.875rem' },
    },
    byZone: { product: 'compact', marketing: 'roomy' },
  },
  zones: [
    { pattern: '/admin/*', zone: 'product' },
    {
      pattern: 'everything else',
      zone: 'marketing',
      voice: { pronoun: 'vous', avoid: ['No jargon above the fold.'] },
    },
  ],
  // `as const` narrows the literal unions in this fixture. Without it the
  // fixture's inferred type is `string` and the `toEqual(FULL_DESIGN)` overload
  // stops matching the decoded value — which is a genuine signal, not noise: it
  // is the same narrowing an app config gets from `satisfies DesignConfig`.
} as const

describe('DesignSchema', () => {
  test('round-trips a complete design system across every key the contract names', () => {
    expect(decodeDesign(FULL_DESIGN)).toEqual(FULL_DESIGN)
  })

  test('accepts a design with only the palette — tokens without a charter are a real state', () => {
    const tokensOnly = { colors: { primary: '#3b5bdb' } }

    expect(decodeDesign(tokensOnly)).toEqual(tokensOnly)
  })

  test('names all twenty-one keys, in the four bands the contract declares', () => {
    // The one place the whole key surface is asserted. A key added without a
    // decision fails here, and so does one silently removed.
    expect(Object.keys(DesignSchema.fields)).toEqual([
      'colorScheme',
      'colors',
      'darkColors',
      'ramps',
      'colorRoles',
      'typeScale',
      'spacing',
      'radius',
      'elevation',
      'motion',
      'breakpoints',
      'density',
      'badgeForm',
      'baseline',
      'components',
      'code',
      'zones',
      'logo',
      'imagery',
      'principles',
      'voice',
    ])
  })

  test('accepts a design with only voice — a design system can be words before it is tokens', () => {
    const voiceOnly = { voice: { pronoun: 'you', avoid: ['No emoji.'] } }

    expect(decodeDesign(voiceOnly)).toEqual(voiceOnly)
  })

  test('rejects a key the design contract does not name', () => {
    expect(() =>
      Schema.decodeUnknownSync(DesignSchema, { onExcessProperty: 'error' })({
        ...FULL_DESIGN,
        typography: { scale: 'major-third' },
      })
    ).toThrow()
  })
})

describe('AppSchema — the `design` key', () => {
  test('decodes the palette at its one position', () => {
    const app = decodeApp({
      name: 'design-app',
      design: { colors: { primary: '#3b5bdb' } },
    })

    expect(app.design?.colors).toEqual({ primary: '#3b5bdb' })
  })

  /*
   * THE REFUSED SHAPES ARE THE POINT OF THESE THREE FIXTURES.
   *
   * They are written inline and NOT through any helper: a helper that moved to
   * the accepted shape would turn the refusal into a decode that passes and
   * proves nothing.
   */
  test('REFUSES the removed top-level `theme` block', () => {
    // The block is refused, not aliased. The refusal reporter turns this into a
    // message naming every destination key — see `removed-keys.ts`.
    expect(() => decodeApp({ name: 'x', theme: { colors: { primary: '#3b5bdb' } } })).toThrow(
      /theme/
    )
  })

  test('REFUSES the removed `design.theme` block', () => {
    expect(() =>
      decodeApp({ name: 'x', design: { theme: { colors: { primary: '#3b5bdb' } } } })
    ).toThrow(/theme/)
  })

  test('REFUSES the removed `design.scales` key', () => {
    expect(() =>
      decodeApp({ name: 'x', design: { scales: { spacing: { '4': '1rem' } } } })
    ).toThrow(/scales/)
  })

  test('carries the full design system through an app decode', () => {
    // A component template is declared alongside, carrying its own guidance:
    // that guidance is a property OF the template, so the two travel together
    // and there is no cross-key reference to break.
    const app = decodeApp({
      name: 'full-design-app',
      components: [
        {
          name: 'section-header',
          type: 'container',
          guidance: { usage: 'A titled band introducing a page section.' },
          children: [{ type: 'text', content: 'x' }],
        },
      ],
      design: FULL_DESIGN,
    })

    expect(app.design?.principles).toEqual([
      'Restraint over ornament',
      'Colour is spent on error, and nowhere else',
    ])
    expect(app.design?.voice?.tone?.destructive).toBe(
      'Name what is deleted, how many, and whether it is reversible.'
    )
    expect(app.design?.colorRoles?.['primary']?.pairsWith).toBe('primary-fg')
  })

  test('an app with no design decodes with the key undefined', () => {
    const app = decodeApp({ name: 'bare-app' })

    expect(app.design).toBeUndefined()
  })
})
