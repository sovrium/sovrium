/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planDesignImport } from './design-import-service'
import type { CanonicalImport, CanonicalToken } from './adapters/import/canonical-tokens-service'

const token = (path: string, type: string, value: unknown): CanonicalToken => ({
  path: path.split('.'),
  type,
  value,
})

const source = (
  light: readonly CanonicalToken[],
  dark?: readonly CanonicalToken[]
): CanonicalImport => ({ light, dark, unmapped: [] })

const paths = (plan: ReturnType<typeof planDesignImport>) =>
  plan.changes.map((change) => change.path.join('.'))

/** A plan importing a light border and the given dark one. */
const withDarkBorder = (value: string) =>
  planDesignImport(
    source([token('color.border', 'color', '#e5e5e5')], [token('color.border', 'color', value)]),
    {}
  )

describe('planDesignImport', () => {
  test('places a colour under its path, the colour group dropped, with its before', () => {
    const plan = planDesignImport(source([token('color.primary', 'color', '#0F766E')]), {
      colors: { primary: '#1d4ed8' },
    })
    expect(plan.changes).toEqual([
      { path: ['colors', 'primary'], before: '#1d4ed8', value: '#0f766e' },
    ])
    expect(plan.design).toEqual({ colors: { primary: '#0f766e' } })
  })

  test('compares by value: a length in px equal to the rem the app paints is no change', () => {
    const plan = planDesignImport(source([token('radius.md', 'dimension', '10px')]), {
      radius: { md: '0.625rem' },
    })
    expect(plan.changes).toEqual([])
  })

  test('an inherited shadcn colour the source repeats is no change', () => {
    const plan = planDesignImport(source([token('color.primary', 'color', '#171717')]), undefined)
    expect(plan.changes).toEqual([])
  })

  test('writes radius and spacing in rem, breakpoints in px', () => {
    const plan = planDesignImport(
      source([
        token('radius.card', 'dimension', '12px'),
        token('spacing.4', 'dimension', { value: 16, unit: 'px' }),
        token('breakpoint.tablet', 'dimension', '48rem'),
      ]),
      {}
    )
    expect(plan.design).toEqual({
      radius: { card: '0.75rem' },
      spacing: { '4': '1rem' },
      breakpoints: { tablet: '768px' },
    })
  })

  test('a dark value equal to what the app already paints in dark writes no dark colour', () => {
    const plan = planDesignImport(
      source(
        [token('color.success', 'color', '#0072b2')],
        [token('color.success', 'color', '#0072b2')]
      ),
      {}
    )
    expect(paths(plan)).toEqual(['colors.success'])
  })

  test('a stated dark value equal to its light one is written where the app paints a derived dark', () => {
    const plan = planDesignImport(
      source(
        [token('color.background', 'color', '#fbfaf7')],
        [token('color.background', 'color', '#fbfaf7')]
      ),
      {}
    )
    expect(plan.changes).toEqual([
      { path: ['colors', 'background'], before: undefined, value: '#fbfaf7' },
      { path: ['darkColors', 'background'], before: undefined, value: '#fbfaf7' },
    ])
  })

  test('a radius or spacing of 1000px or more is written in px, a shorter one in rem', () => {
    const plan = planDesignImport(
      source([
        token('radius.pill', 'dimension', '9999px'),
        token('radius.capsule', 'dimension', '62.5rem'),
        token('spacing.wide', 'dimension', '999px'),
      ]),
      {}
    )
    expect(plan.changes.map((change) => [change.path.join('.'), change.value])).toEqual([
      ['radius.capsule', '1000px'],
      ['radius.pill', '9999px'],
      ['spacing.wide', '62.4375rem'],
    ])
  })

  test('a differing dark value goes to darkColors', () => {
    const plan = planDesignImport(
      source(
        [token('color.surface', 'color', '#f4f5f7')],
        [token('color.surface', 'color', '#141619')]
      ),
      {}
    )
    expect(paths(plan)).toEqual(['colors.surface', 'darkColors.surface'])
  })

  test('splits a family stack and places a ladder text style, reporting one off the ladder', () => {
    const style = { fontSize: { value: 2.25, unit: 'rem' }, lineHeight: 1.2, fontWeight: 700 }
    const plan = planDesignImport(
      source([
        token('font.display', 'fontFamily', ['Fraunces', 'Georgia', 'serif']),
        token('typography.h1', 'typography', style),
        token('typography.hero-xl', 'typography', style),
      ]),
      {}
    )
    expect(plan.design).toEqual({
      typeScale: {
        families: { display: { family: 'Fraunces', fallback: 'Georgia, serif' } },
        steps: { h1: { size: '2.25rem', lineHeight: 1.2, weight: 700 } },
      },
    })
    expect(plan.unmapped).toContainEqual(
      expect.objectContaining({ token: 'typography.hero-xl', kind: 'text-style' })
    )
  })

  test('a family a type role is set in proposes no face when a face of the app paints it', () => {
    const role = (family: string): CanonicalToken => ({
      ...token('font.body', 'fontFamily', family),
      roleFamily: true,
    })
    expect(paths(planDesignImport(source([role("'Geist Variable', sans-serif")]), {}))).toEqual([])
    expect(
      paths(
        planDesignImport(source([role('Inter, sans-serif')]), {
          typeScale: { families: { sans: { family: 'Inter' } } },
        })
      )
    ).toEqual([])
    expect(paths(planDesignImport(source([role('Inter, sans-serif')]), {}))).toEqual([
      'typeScale.families.body.fallback',
      'typeScale.families.body.family',
    ])
    expect(
      paths(planDesignImport(source([token('font.body', 'fontFamily', 'Geist Variable')]), {}))
    ).toEqual(['typeScale.families.body.family'])
  })

  test('reports a length outside a placing group and a type with no home', () => {
    const plan = planDesignImport(
      source([
        token('padding-default', 'dimension', '16px'),
        token('duration.fast', 'duration', { value: 150, unit: 'ms' }),
      ]),
      {}
    )
    expect(plan.unmapped.map((entry) => entry.kind)).toEqual(['group', 'token-type'])
    expect(plan.changes).toEqual([])
  })

  test('never removes a key the source does not mention', () => {
    const plan = planDesignImport(source([token('color.primary', 'color', '#0f766e')]), {
      colors: { primary: '#1d4ed8', signal: '#d97706' },
      darkColors: { primary: '#93c5fd' },
    })
    expect(plan.design).toEqual({
      colors: { primary: '#0f766e', signal: '#d97706' },
      darkColors: { primary: '#93c5fd' },
    })
  })

  test('compares a translucent colour by its alpha too', () => {
    expect(paths(withDarkBorder('#ffffff1a'))).toEqual([])
    expect(paths(withDarkBorder('rgba(255, 255, 255, 0.1)'))).toEqual([])
    expect(paths(withDarkBorder('#ffffff'))).toEqual(['darkColors.border'])
  })
})

describe('names that collide with Object.prototype', () => {
  test('a `constructor` colour is an addition compared with nothing, not with Object', () => {
    const plan = planDesignImport(
      source(
        [token('color.constructor', 'color', '#0f766e')],
        [token('color.constructor', 'color', '#99f6e4')]
      ),
      { colors: {}, darkColors: {} }
    )
    expect(plan.changes).toEqual([
      { path: ['colors', 'constructor'], before: undefined, value: '#0f766e' },
      { path: ['darkColors', 'constructor'], before: undefined, value: '#99f6e4' },
    ])
  })
})

describe('colours the config cannot hold', () => {
  test.each([
    'oklab(0.6 0.1 0.1)',
    'lab(50% 40 59)',
    'lch(52% 72 56)',
    'hwb(194 0% 0%)',
    'color(display-p3 1 0 0)',
  ])('%s is reported, never written', (value) => {
    const plan = planDesignImport(source([token('color.brand', 'color', value)]), {})
    expect(plan.changes).toEqual([])
    expect(plan.unmapped).toHaveLength(1)
    expect(plan.unmapped[0]?.kind).toBe('token-type')
    expect(plan.unmapped[0]?.reason).toContain('is not one `design.colors` holds')
  })

  test('a DTCG colour in a space the config cannot hold, with no hex, is reported naming the space', () => {
    const plan = planDesignImport(
      source([token('color.brand', 'color', { colorSpace: 'display-p3', components: [1, 0, 0] })]),
      {}
    )
    expect(plan.changes).toEqual([])
    expect(plan.unmapped[0]?.reason).toContain('`display-p3`')
  })

  test('a colour call carrying more than a colour is reported, not written', () => {
    const plan = planDesignImport(source([token('color.brand', 'color', 'rgb(0 0 0; x)')]), {})
    expect(plan.changes).toEqual([])
    expect(plan.unmapped[0]?.reason).toContain('not one `design.colors` accepts')
  })
})
