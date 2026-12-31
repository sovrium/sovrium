/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { resolveDensityStep, resolveGoverningZone } from './density-service'
import type { Density } from './density'

const STEP = { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' }
const STEPS = { compact: STEP, cozy: STEP, roomy: STEP }

const density = (extra: Partial<Density>): Density => ({ steps: STEPS, ...extra })

describe('resolveGoverningZone', () => {
  const zones = [
    { pattern: 'everything else', zone: 'workspace' },
    { pattern: '/docs/*', zone: 'documentation' },
    { pattern: '/docs/api', zone: 'reference' },
    { pattern: '/blog/*/comments', zone: 'community' },
  ]

  it('returns undefined without a zone map', () => {
    expect(resolveGoverningZone(undefined, '/')).toBeUndefined()
    expect(resolveGoverningZone([], '/')).toBeUndefined()
  })

  it('ranks the most specific match first, whatever the declaration order', () => {
    expect(resolveGoverningZone(zones, '/docs/api/users')).toBe('reference')
    expect(resolveGoverningZone(zones, '/docs/guide')).toBe('documentation')
    expect(resolveGoverningZone(zones, '/docs')).toBe('documentation')
  })

  it('ranks the catch-all last, in any casing', () => {
    expect(resolveGoverningZone(zones, '/pricing')).toBe('workspace')
    expect(resolveGoverningZone([{ pattern: 'Everything Else', zone: 'x' }], '/a')).toBe('x')
  })

  it('matches a mid-pattern wildcard against exactly one segment', () => {
    expect(resolveGoverningZone(zones, '/blog/launch/comments')).toBe('community')
    expect(resolveGoverningZone(zones, '/blog/comments')).toBe('workspace')
  })

  it('treats `/` as a prefix of every page, beating the catch-all', () => {
    const rooted = [
      { pattern: 'everything else', zone: 'workspace' },
      { pattern: '/', zone: 'public' },
    ]
    expect(resolveGoverningZone(rooted, '/app/requests')).toBe('public')
  })

  it('strips a declared language prefix from the page path and the pattern', () => {
    expect(resolveGoverningZone(zones, '/fr/docs/guide', ['en', 'fr'])).toBe('documentation')
    expect(resolveGoverningZone([{ pattern: '/{lang}/help', zone: 'help' }], '/help', ['en'])).toBe(
      'help'
    )
  })

  it('lets a pattern that is not root-relative govern nothing, and ignores padding', () => {
    expect(resolveGoverningZone([{ pattern: 'docs', zone: 'd' }], '/docs')).toBeUndefined()
    expect(resolveGoverningZone([{ pattern: ' /docs ', zone: 'd' }], '/docs/a')).toBe('d')
    expect(resolveGoverningZone([{ pattern: ' everything else ', zone: 'x' }], '/a')).toBe('x')
  })

  it('breaks a tie between two catch-alls on the zone name, not declaration order', () => {
    const twice = [
      { pattern: 'everything else', zone: 'zeta' },
      { pattern: 'everything else', zone: 'alpha' },
    ]
    expect(resolveGoverningZone(twice, '/a')).toBe('alpha')
  })

  it('returns undefined when no entry matches', () => {
    expect(resolveGoverningZone([{ pattern: '/docs', zone: 'd' }], '/blog')).toBeUndefined()
  })
})

describe('resolveDensityStep', () => {
  it('falls back to compact when the app declares no design or no density', () => {
    expect(resolveDensityStep(undefined, '/')).toBe('compact')
    expect(resolveDensityStep({}, '/')).toBe('compact')
    expect(resolveDensityStep({ density: density({}) }, '/')).toBe('compact')
  })

  it('uses the declared default', () => {
    expect(resolveDensityStep({ density: density({ default: 'cozy' }) }, '/teams')).toBe('cozy')
  })

  it("prefers the governing zone's step over the default", () => {
    const design = {
      zones: [
        { pattern: '/app/*', zone: 'workspace' },
        { pattern: 'everything else', zone: 'public' },
      ],
      density: density({ default: 'cozy', byZone: { public: 'roomy' } }),
    }
    expect(resolveDensityStep(design, '/')).toBe('roomy')
    expect(resolveDensityStep(design, '/app/requests')).toBe('cozy')
  })

  it('falls back to compact when the zone has no step and no default is declared', () => {
    const design = {
      zones: [{ pattern: '/app', zone: 'workspace' }],
      density: density({ byZone: { marketing: 'roomy' } }),
    }
    expect(resolveDensityStep(design, '/app/requests')).toBe('compact')
  })
})
