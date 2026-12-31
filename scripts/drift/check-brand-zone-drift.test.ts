/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Brand Zone Drift check.
 *
 * Every test drives a PURE helper with an inline fixture — no filesystem, no
 * subprocess, no real `src/templates/` tree. The filesystem shell (`discoverApps`,
 * `loadRouteExtraction`, `collectZoneInventory`) is exercised by running the
 * check against the real tree, not from here.
 *
 * The load-bearing test is `THE REGRESSION`: a zone map, in the typed spelling
 * the check reads, replayed against a real route shape. It must produce the two
 * defects this check reads: an uncovered `/meet-an-engineer` declared by a FORM,
 * and the `auth` entry that is not a path at all.
 */

import { describe, expect, test } from 'bun:test'
import {
  type DeclaredRoute,
  type RouteExtraction,
  type TypedZoneExtraction,
  type ZoneAppInput,
  type ZoneEntry,
  collectDeclaredRoutes,
  declaresZoneMap,
  evaluateAllZones,
  evaluateZoneApp,
  formatZoneReport,
  governingEntry,
  isSkippedApp,
  matchesPattern,
  normalizePattern,
  readTypedZones,
  stripLangPrefix,
} from './check-brand-zone-drift'

// =============================================================================
// Fixtures
// =============================================================================

const CODES: readonly string[] = ['en', 'fr']

const route = (over: Partial<DeclaredRoute> & { readonly path: string }): DeclaredRoute => {
  const normalized = stripLangPrefix(over.path, CODES)
  return {
    kind: 'page',
    normalized,
    segments: normalized.split('/').filter((s) => s !== ''),
    ...over,
  }
}

/**
 * A `design.zones[]` map, written as `pattern → zone` tuples.
 *
 * The compact spelling is a TEST convenience and nothing more — it never leaves
 * this file, and the check itself reads exactly one spelling of the map: the
 * typed array `readTypedZones` returns.
 */
const zonesOf = (...specs: readonly (readonly [string, string])[]): TypedZoneExtraction => ({
  kind: 'declared',
  zones: specs.map(([pattern, zone]) => ({ pattern, zone })),
})

const extraction = (
  routes: readonly DeclaredRoute[],
  typedZones: TypedZoneExtraction = { kind: 'absent' }
): RouteExtraction =>
  routes.length === 0
    ? { kind: 'no-routes', appName: 'an-app', languageCodes: CODES, typedZones }
    : { kind: 'read', appName: 'an-app', routes, languageCodes: CODES, typedZones }

const appInput = (
  typedZones: TypedZoneExtraction,
  routes: readonly DeclaredRoute[]
): ZoneAppInput => ({
  app: 'studio',
  // Fixture strings only — nothing is read.
  configPath: 'fixtures/studio/app.ts',
  routes: extraction(routes, typedZones),
})

const kinds = (findings: readonly { readonly kind: string }[]): readonly string[] =>
  findings.map((f) => f.kind)

/** An app whose map and routes are in order — the sentinel baseline. */
const cleanApp = (): ZoneAppInput =>
  appInput(zonesOf(['/discover', 'marketing'], ['everything else', 'product']), [
    route({ path: '/discover' }),
    route({ path: '/projects/:id' }),
  ])

/** One zone entry in the shared pattern model, for the matcher tests. */
const entryOf = (pattern: string, zone = 'z'): ZoneEntry => {
  if (/^everything\s+else$/i.test(pattern)) {
    return { raw: pattern, catchAll: true, segments: [], zone }
  }
  const normalized = normalizePattern(pattern, CODES)
  return {
    raw: pattern,
    catchAll: false,
    pattern: normalized.pattern,
    segments: normalized.segments,
    zone,
  }
}

/** A map in the shape `governingEntry` consumes. */
const mapOf = (
  ...specs: readonly (readonly [string, string])[]
): { readonly entries: readonly ZoneEntry[] } => ({
  entries: specs.map(([pattern, zone]) => entryOf(pattern, zone)),
})

// =============================================================================
// readTypedZones — tri-state, and `absent` is claimed only when it is true
// =============================================================================

describe('readTypedZones', () => {
  test('reads a well-formed map', () => {
    const read = readTypedZones({ design: { zones: [{ pattern: '/*', zone: 'marketing' }] } })

    expect(read).toEqual({ kind: 'declared', zones: [{ pattern: '/*', zone: 'marketing' }] })
  })

  test('a leftover `accentBudget` is NOT carried — the schema has no such key', () => {
    // `sovrium validate` refuses the key; this reader is not the place to judge it.
    const read = readTypedZones({
      design: { zones: [{ pattern: '/docs/*', zone: 'documentation', accentBudget: 'product' }] },
    })

    expect(read).toEqual({
      kind: 'declared',
      zones: [{ pattern: '/docs/*', zone: 'documentation' }],
    })
  })

  test('no `design` key, and a `design` without `zones`, are both ABSENT', () => {
    expect(readTypedZones({}).kind).toBe('absent')
    expect(readTypedZones({ design: { voice: { pronoun: 'tu' } } }).kind).toBe('absent')
  })

  test('a wrong SHAPE is MALFORMED, never absent — an unknown must not read as a zero', () => {
    expect(readTypedZones({ design: { zones: {} } }).kind).toBe('malformed')
    expect(readTypedZones({ design: { zones: [null] } }).kind).toBe('malformed')
    expect(readTypedZones({ design: { zones: [{ pattern: '/a' }] } }).kind).toBe('malformed')
    expect(readTypedZones({ design: 'a string' }).kind).toBe('malformed')
  })
})

// =============================================================================
// matchesPattern + governingEntry — prefix semantics and specificity
// =============================================================================

describe('matchesPattern', () => {
  test('a zone owns its own index and everything below it', () => {
    expect(matchesPattern(entryOf('/apps'), ['apps'], CODES)).toBe(true)
    expect(matchesPattern(entryOf('/apps'), ['apps', 'website'], CODES)).toBe(true)
    expect(matchesPattern(entryOf('/apps/*'), ['apps'], CODES)).toBe(true)
  })

  test('matching is SEGMENT-wise, never string-prefix', () => {
    expect(matchesPattern(entryOf('/app'), ['apps'], CODES)).toBe(false)
    expect(matchesPattern(entryOf('/p'), ['projects', 'x'], CODES)).toBe(false)
  })

  test('a mid-pattern `*` matches exactly one segment', () => {
    expect(matchesPattern(entryOf('/apps/*/detail'), ['apps', 'crm', 'detail'], CODES)).toBe(true)
    expect(matchesPattern(entryOf('/apps/*/detail'), ['apps', 'detail'], CODES)).toBe(false)
  })

  test('a pattern longer than the path never matches', () => {
    expect(matchesPattern(entryOf('/a/b/c'), ['a', 'b'], CODES)).toBe(false)
  })

  test('the catch-all matches everything', () => {
    expect(matchesPattern(entryOf('everything else'), ['anything', 'at', 'all'], CODES)).toBe(true)
  })
})

describe('governingEntry', () => {
  const websiteMap = mapOf(
    ['/*', 'marketing'],
    ['/docs/*', 'documentation'],
    ['/apps/*', 'gallery'],
    ['/404', 'none']
  )
  const zoneOf = (path: string): string | undefined =>
    governingEntry(websiteMap, stripLangPrefix(path, CODES).split('/').filter(Boolean), CODES)?.zone

  test('the MOST SPECIFIC pattern wins, not the first one written', () => {
    // `/*` is written first and matches everything; it must not swallow the rest.
    expect(zoneOf('/en/docs/:slug')).toBe('documentation')
    expect(zoneOf('/apps/website')).toBe('gallery')
    expect(zoneOf('/404')).toBe('none')
    expect(zoneOf('/about')).toBe('marketing')
  })

  test('an explicit root pattern beats the `everything else` catch-all', () => {
    const map = mapOf(['everything else', 'product'], ['/', 'marketing'])

    expect(governingEntry(map, ['anything'], CODES)?.zone).toBe('marketing')
  })

  test('nothing matches when no pattern covers the path and there is no catch-all', () => {
    expect(governingEntry(mapOf(['/discover', 'marketing']), ['sign-in'], CODES)).toBeUndefined()
  })
})

// =============================================================================
// evaluateZoneApp — the two assertions
// =============================================================================

describe('evaluateZoneApp', () => {
  test('a map that describes its routes produces NO finding', () => {
    const findings = evaluateZoneApp(
      appInput(zonesOf(['/discover', 'marketing'], ['everything else', 'product']), [
        route({ path: '/discover' }),
        route({ path: '/projects/:id' }),
      ])
    )

    expect(findings).toEqual([])
  })

  test('(a) COVERAGE: a route matching no pattern is reported', () => {
    const findings = evaluateZoneApp(
      appInput(zonesOf(['/discover', 'marketing']), [
        route({ path: '/discover' }),
        route({ path: '/sign-in' }),
      ])
    )

    expect(kinds(findings)).toContain('coverage')
    expect(findings.find((f) => f.kind === 'coverage')?.detail?.join('\n')).toContain('/sign-in')
  })

  test('(a) COVERAGE: a FORM path counts as a declared route', () => {
    // A `pages[]`-only enumeration would call an app's most-linked public CTA
    // nonexistent.
    const findings = evaluateZoneApp(
      appInput(zonesOf(['/discover', 'marketing']), [
        route({ path: '/discover' }),
        route({ path: '/meet-an-engineer', kind: 'form', name: 'qualification' }),
      ])
    )

    const coverage = findings.find((f) => f.kind === 'coverage')
    expect(coverage?.detail?.join('\n')).toContain('form `/meet-an-engineer`')
  })

  test('(a) COVERAGE: a `redirects[].from` counts too', () => {
    const findings = evaluateZoneApp(
      appInput(zonesOf(['/studio', 'marketing']), [
        route({ path: '/studio' }),
        route({ path: '/products/platform', kind: 'redirect' }),
      ])
    )

    expect(findings.find((f) => f.kind === 'coverage')?.detail?.join('\n')).toContain(
      'redirect `/products/platform`'
    )
  })

  test('(b) LIVENESS: a pattern matching no route is reported', () => {
    const findings = evaluateZoneApp(
      appInput(
        zonesOf(
          ['/discover', 'marketing'],
          ['/deleted', 'marketing'],
          ['everything else', 'product']
        ),
        [route({ path: '/discover' })]
      )
    )

    const liveness = findings.filter((f) => f.kind === 'liveness')
    expect(liveness).toHaveLength(1)
    expect(liveness[0]?.message).toContain('/deleted')
  })
})

// =============================================================================
// collectDeclaredRoutes — every form answers at its canonical `/forms/{name}`
// =============================================================================

describe('collectDeclaredRoutes', () => {
  test('a form with no `path` is routed at `/forms/{name}`', () => {
    const routes = collectDeclaredRoutes({ forms: [{ name: 'x' }] }, CODES)

    expect(routes).not.toBe('bad')
    expect(routes === 'bad' ? [] : routes.map((r) => `${r.kind} ${r.path}`)).toEqual([
      'form /forms/x',
    ])
  })

  test('a form WITH a `path` is routed at both its canonical route and its path', () => {
    const routes = collectDeclaredRoutes({ forms: [{ name: 'x', path: '/contact' }] }, CODES)

    expect(routes === 'bad' ? [] : routes.map((r) => r.path)).toEqual(['/forms/x', '/contact'])
  })

  test('a `/forms/*` zone over a form named `x` with no `path` is LIVE', () => {
    const routes = collectDeclaredRoutes({ forms: [{ name: 'x' }] }, CODES)
    if (routes === 'bad') throw new Error('fixture unexpectedly unreadable')

    const findings = evaluateZoneApp(appInput(zonesOf(['/forms/*', 'public']), routes))

    expect(findings).toEqual([])
  })

  test('a collection that is not an array of objects is `bad`', () => {
    expect(collectDeclaredRoutes({ forms: 'nope' }, CODES)).toBe('bad')
    expect(collectDeclaredRoutes({ pages: [null] }, CODES)).toBe('bad')
  })
})

// =============================================================================
// The semantic the typed map carries
//
// Tested here rather than folded into the assertion tests above because it is
// a RULE about how the map is read, not an example of a map being wrong.
// =============================================================================

describe('`zone: "none"` — the reserved word', () => {
  test('a route governed by `none` is COVERED — assertion (a) does not flag it', () => {
    // `/404` belongs to no zone. The route is accounted for; the account is
    // "deliberately outside the zone system".
    const findings = evaluateZoneApp(
      appInput(zonesOf(['/404', 'none'], ['everything else', 'marketing']), [
        route({ path: '/404' }),
        route({ path: '/about' }),
      ])
    )

    expect(findings).toEqual([])
  })
})

// =============================================================================
// Anti-silent-pass
// =============================================================================

describe('anti-silent-pass', () => {
  test('an UNREADABLE config SKIPS the assertions and says so — never "no routes"', () => {
    const findings = evaluateZoneApp({
      app: 'studio',
      configPath: 'fixtures/studio/app.ts',
      routes: { kind: 'unreadable', reason: 'app.ts failed to load: boom' },
    })

    expect(kinds(findings)).toEqual(['zones-unreadable'])
    expect(findings[0]?.detail?.join('\n')).toContain('SKIPPED')
    // Crucially: NO liveness finding, because the route set is unknown, and no
    // clean pass either.
    expect(kinds(findings)).not.toContain('liveness')
  })

  test('a map whose entries ALL fail reports SKIPPED, never a pass', () => {
    const findings = evaluateZoneApp(
      appInput(zonesOf(['auth', 'product'], ['discover', 'marketing']), [
        route({ path: '/discover' }),
      ])
    )

    expect(kinds(findings)).toContain('zones-unreadable')
    expect(findings.find((f) => f.kind === 'zones-unreadable')?.message).toContain('SKIPPED')
  })

  test('PER-ENTRY: one bad entry does NOT take the other assertions offline', () => {
    const findings = evaluateZoneApp(
      appInput(zonesOf(['/meetings', 'marketing'], ['auth', 'product']), [
        route({ path: '/meetings/:id' }),
        route({ path: '/sign-in' }),
      ])
    )

    // The refused entry is reported AND coverage still ran over the map.
    expect(kinds(findings)).toContain('entry-shape')
    expect(kinds(findings)).toContain('coverage')
  })

  test('ABSENCE IS A LOUD SKIP: routes declared and NO `design.zones` is no finding', () => {
    // Zones are opt-in for a template. The skip is NAMED in the scope line by
    // the shell (`isSkippedApp`), and the roster floor below is what stops
    // absence everywhere from reading as a clean run.
    const input = appInput({ kind: 'absent' }, [route({ path: '/discover' })])

    expect(evaluateZoneApp(input)).toEqual([])
    expect(isSkippedApp(input)).toBe(true)
    expect(declaresZoneMap(input)).toBe(false)
  })

  test('no zones and NO routes is legal — nothing to cover is not the same as opting out', () => {
    expect(evaluateZoneApp(appInput({ kind: 'absent' }, []))).toEqual([])
  })

  test('a MALFORMED `design.zones` SKIPS the assertions and says so', () => {
    const findings = evaluateZoneApp(
      appInput({ kind: 'malformed', reason: '`design.zones` is present but is not an array.' }, [
        route({ path: '/discover' }),
      ])
    )

    expect(kinds(findings)).toContain('zones-unreadable')
    expect(findings.find((f) => f.kind === 'zones-unreadable')?.message).toContain('MALFORMED')
    // Never silently downgraded to "this app has no zones".
    expect(kinds(findings)).not.toContain('coverage')
  })

  test('a typed pattern that is neither a path nor the catch-all is REFUSED, not coerced', () => {
    // `'discover'` must not be read as `/discover`: that would let it govern
    // routes its author never named. The route it was meant to cover surfaces
    // as a coverage finding instead.
    const findings = evaluateZoneApp(
      appInput(zonesOf(['discover', 'marketing'], ['/discover', 'marketing']), [
        route({ path: '/discover' }),
      ])
    )

    expect(kinds(findings)).toContain('entry-shape')
    expect(findings.find((f) => f.kind === 'entry-shape')?.message).toContain('design.zones')
    // The OTHER entry still governed its route — one bad entry does not take
    // the map offline.
    expect(kinds(findings)).not.toContain('coverage')
  })
})

// =============================================================================
// The roster floor
//
// A `sawAnyZoneMap` precondition would let total absence DISARM the sentinel
// rather than trip it. The tests are paired so that the guard's silence is also
// asserted.
// =============================================================================

describe('sentinels', () => {
  test('a roster with product zones only does not throw', () => {
    expect(() =>
      evaluateAllZones([
        appInput(zonesOf(['/login', 'auth'], ['/*', 'console']), [
          route({ path: '/login' }),
          route({ path: '/tables' }),
        ]),
      ])
    ).not.toThrow()
  })

  test('THE FLOOR: a roster where NO template declares a map THROWS', () => {
    expect(() =>
      evaluateAllZones([
        appInput({ kind: 'absent' }, [route({ path: '/discover' })]),
        appInput({ kind: 'absent' }, [route({ path: '/about' })]),
      ])
    ).toThrow(/the floor is 1/)
  })

  test('ONE template without a map is a skip, not a throw, while another declares one', () => {
    const findings = evaluateAllZones([
      cleanApp(),
      appInput({ kind: 'absent' }, [route({ path: '/about' })]),
    ])

    expect(findings).toEqual([])
  })

  test('an EMPTY roster THROWS — `src/templates/` vanishing is not a clean run', () => {
    expect(() => evaluateAllZones([])).toThrow(/the floor is 1/)
    expect(() => evaluateAllZones([{ app: 'x' }])).toThrow(/the floor is 1/)
  })

  test('an UNREADABLE config beside a mapped template reports, and does not throw', () => {
    expect(() =>
      evaluateAllZones([
        cleanApp(),
        { app: 'studio', routes: { kind: 'unreadable', reason: 'app.ts failed to load: boom' } },
      ])
    ).not.toThrow()
  })

  test('a clean roster throws nothing at all', () => {
    expect(evaluateAllZones([cleanApp()])).toEqual([])
  })
})

// =============================================================================
// THE REGRESSION — a map with an uncovered form and an entry that is no path
// =============================================================================

describe('THE REGRESSION: a zone map with two defects', () => {
  /** The zone map, in the typed spelling the check reads. */
  const OLD_ZONES: readonly (readonly [string, string])[] = [
    ['/discover', 'marketing'],
    ['/meetings', 'marketing'],
    ['/thanks', 'marketing'],
    ['auth', 'product'],
  ]

  const STUDIO_ROUTES: readonly DeclaredRoute[] = [
    route({ path: '/discover' }),
    route({ path: '/thanks' }),
    route({ path: '/book' }),
    route({ path: '/meet-an-engineer', kind: 'form', name: 'qualification' }),
    route({ path: '/meetings/:id', name: 'meeting-report' }),
    route({ path: '/projects/:id' }),
    route({ path: '/sign-in' }),
  ]

  const findings = evaluateZoneApp(appInput(zonesOf(...OLD_ZONES), STUDIO_ROUTES))

  test('the FORM-declared public CTA is reported as belonging to no zone', () => {
    expect(findings.find((f) => f.kind === 'coverage')?.detail?.join('\n')).toContain(
      '/meet-an-engineer'
    )
  })

  test('`auth` is reported as not being a path', () => {
    const shape = findings.filter((f) => f.kind === 'entry-shape')

    expect(shape).toHaveLength(1)
    expect(shape[0]?.message).toContain('auth')
  })

  test('the corrected map is clean', () => {
    const corrected = evaluateZoneApp(
      appInput(
        zonesOf(
          ['/discover', 'marketing'],
          ['/meet-an-engineer', 'marketing'],
          ['/book', 'marketing'],
          ['/thanks', 'marketing'],
          ['everything else', 'product']
        ),
        STUDIO_ROUTES
      )
    )

    expect(corrected).toEqual([])
  })
})

// =============================================================================
// formatZoneReport
// =============================================================================

describe('formatZoneReport', () => {
  test('a clean run says so', () => {
    expect(formatZoneReport([])).toContain('no drift')
  })

  test('every finding class has a label, and every message reaches the report', () => {
    const report = formatZoneReport([
      { app: 'a', kind: 'coverage', message: 'route in no zone', detail: ['      /x'] },
      { app: 'a', kind: 'entry-shape', message: 'pattern refused' },
      { app: 'a', kind: 'zones-unreadable', message: 'map unreadable' },
    ])

    expect(report).toContain('COVERAGE')
    expect(report).toContain('ENTRY SHAPE')
    expect(report).toContain('UNREADABLE')
    expect(report).toContain('route in no zone')
    expect(report).toContain('/x')
  })
})
