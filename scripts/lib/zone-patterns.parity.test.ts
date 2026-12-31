/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The zone grammar has TWO implementations, and this file is what keeps them
 * one grammar.
 *
 * `scripts/lib/zone-patterns.ts` is what the Brand Zone Drift gate applies at
 * build time; `src/domain/models/app/design/density-service.ts` is what the
 * runtime applies when it decides the density step a page renders at. `src/`
 * may not import `scripts/`, so the runtime carries its own copy — and nothing
 * but this table stops the two from drifting apart, which would leave the gate
 * and the served page disagreeing about which zone a page belongs to.
 *
 * The scripts side is driven exactly as `check-brand-zone-drift.ts` drives it
 * (`buildTypedZoneMap` + the route reader): the pattern is trimmed, the
 * catch-all phrase is recognised on the trimmed text, a pattern that is not
 * root-relative is REFUSED (it governs nothing), and a route has its language
 * prefix stripped before it is split.
 */

import { describe, expect, test } from 'bun:test'
import { resolveGoverningZone } from '@/domain/models/app/design/density-service'
import {
  CATCH_ALL_PHRASE,
  governingEntry,
  normalizePattern,
  pathSegments,
  stripLangPrefix,
  type ZoneEntry,
} from './zone-patterns'

interface Zone {
  readonly pattern: string
  readonly zone: string
}

interface ParityCase {
  readonly name: string
  readonly zones: readonly Zone[]
  readonly codes?: readonly string[]
  readonly paths: readonly string[]
}

/** The gate's reading of a zone map — see the header. */
const gateGoverningZone = (
  zones: readonly Zone[],
  path: string,
  codes: readonly string[]
): string | undefined => {
  const entries = zones.flatMap((zone): readonly ZoneEntry[] => {
    const trimmed = zone.pattern.trim()
    const raw = `\`${zone.pattern}\` → ${zone.zone}`
    if (CATCH_ALL_PHRASE.test(trimmed)) {
      return [{ raw, catchAll: true, segments: [], zone: zone.zone }]
    }
    if (!trimmed.startsWith('/')) return []
    const { pattern, segments } = normalizePattern(trimmed, codes)
    return [{ raw, catchAll: false, pattern, segments, zone: zone.zone }]
  })
  const segments = pathSegments(stripLangPrefix(path, codes))
  return governingEntry({ entries }, segments, codes)?.zone
}

const CASES: readonly ParityCase[] = [
  {
    // src/admin/config/design.ts — the operator console's real map.
    name: 'operator console',
    zones: [
      { pattern: '/login', zone: 'auth' },
      { pattern: '/forgot-password', zone: 'auth' },
      { pattern: '/reset-password', zone: 'auth' },
      { pattern: '/design-system', zone: 'design-console' },
      { pattern: '/*', zone: 'console' },
    ],
    paths: ['/', '/login', '/design-system', '/design-system/colors', '/tables/users', '/logins'],
  },
  {
    // the templates' `config/design.yaml` files, and the design-key spec fixtures.
    name: 'product + catch-all',
    zones: [
      { pattern: '/admin/*', zone: 'product' },
      { pattern: 'everything else', zone: 'marketing' },
    ],
    paths: ['/', '/admin', '/admin/posts', '/blog/hello', '/administrator'],
  },
  {
    name: 'workspace + catch-all (design-key density fixture)',
    zones: [
      { pattern: '/app/*', zone: 'workspace' },
      { pattern: 'everything else', zone: 'public' },
    ],
    paths: ['/', '/app', '/app/board', '/pricing'],
  },
  {
    name: '`/` outranks the catch-all, whatever the declaration order',
    zones: [
      { pattern: 'everything else', zone: 'catch-all' },
      { pattern: '/', zone: 'root' },
      { pattern: '/app/*', zone: 'workspace' },
    ],
    paths: ['/', '/pricing', '/app/board'],
  },
  {
    name: 'language prefixes on patterns and paths',
    codes: ['en', 'fr'],
    zones: [
      { pattern: '/{lang}/docs/*', zone: 'documentation' },
      { pattern: '/en/pricing', zone: 'marketing' },
      { pattern: '/:lang/app', zone: 'workspace' },
      { pattern: 'Everything Else', zone: 'public' },
    ],
    paths: ['/docs/start', '/en/docs/start', '/fr/docs/start', '/pricing', '/fr/app/x', '/de/docs'],
  },
  {
    name: 'wildcard segments and equal specificity',
    zones: [
      { pattern: '/*/b/c', zone: 'star-first' },
      { pattern: '/a/*/c', zone: 'star-middle' },
      { pattern: '/a', zone: 'a' },
    ],
    paths: ['/a/b/c', '/x/b/c', '/a/y/c', '/a/y', '/b'],
  },
  {
    name: 'one pattern written twice, and two catch-alls',
    zones: [
      { pattern: '/docs/*', zone: 'documentation' },
      { pattern: '/docs', zone: 'marketing' },
      { pattern: 'everything else', zone: 'zeta' },
      { pattern: 'everything else', zone: 'alpha' },
    ],
    paths: ['/docs', '/docs/a', '/other'],
  },
  {
    name: 'refused and padded patterns',
    zones: [
      { pattern: 'docs', zone: 'refused' },
      { pattern: '  /pricing  ', zone: 'padded' },
      { pattern: '  everything else ', zone: 'catch-all' },
    ],
    paths: ['/docs', '/pricing', '/'],
  },
  {
    name: 'no match at all',
    zones: [{ pattern: '/app/*', zone: 'workspace' }],
    paths: ['/', '/pricing'],
  },
]

describe('zone grammar parity: Brand Zone Drift vs the density runtime', () => {
  for (const parityCase of CASES) {
    test(parityCase.name, () => {
      const codes = parityCase.codes ?? []
      const verdicts = parityCase.paths.map((path) => ({
        path,
        gate: gateGoverningZone(parityCase.zones, path, codes),
        runtime: resolveGoverningZone(parityCase.zones, path, codes),
      }))
      expect(verdicts.map(({ path, runtime }) => ({ path, zone: runtime }))).toEqual(
        verdicts.map(({ path, gate }) => ({ path, zone: gate }))
      )
    })
  }

  test('the table is not vacuous: `/` beats the catch-all on both sides', () => {
    const zones = [
      { pattern: 'everything else', zone: 'catch-all' },
      { pattern: '/', zone: 'root' },
    ]
    expect(gateGoverningZone(zones, '/pricing', [])).toBe('root')
    expect(resolveGoverningZone(zones, '/pricing')).toBe('root')
  })
})
