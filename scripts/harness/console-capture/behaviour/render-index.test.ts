/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderIndex } from './render-index'
import { buildManifest, NO_INJECTION, type BehaviourManifest, type ShotRecord } from './shot-record'

const base: ShotRecord = {
  id: 'crm/empty/app/pages/home/default/desktop-light',
  host: 'crm',
  hostKind: 'template',
  dataset: 'empty',
  surface: 'app',
  scenario: 'pages',
  item: 'home',
  state: 'default',
  route: '/',
  status: 200,
  viewport: { name: 'desktop', width: 1440, height: 900, isMobile: false },
  scheme: 'light',
  darkApplied: false,
  role: 'anonymous',
  locale: 'en',
  mode: 'full',
  unlocked: false,
  files: ['captures/app/empty/pages/home/default/desktop-light.png'],
  cssWidth: 1440,
  cssHeight: 2000,
  parts: 0,
  dpr: 2,
  clipped: false,
  requests: { total: 4, rateLimited: 0, rateLimitedPaths: [], serverErrors: 0 },
  pageErrors: [],
  consoleErrors: [],
  loadingMarkersLeft: {},
  sha256: ['a1'],
  mutations: [],
  masks: [],
  durationMs: 10,
  injected: NO_INJECTION,
}

/** The golden: three shots, one dark, one fault. */
const threeShots = (): BehaviourManifest =>
  buildManifest(
    {
      runId: '2026-10-13',
      folder: 'docs/user-stories/template-apps/crm/reviews/2026-10-13',
      engine: { sha: 'deadbeef', dirty: true },
      version: '0.37.0',
      clock: '2026-09-24T10:00:00.000Z',
      seedDay: '2026-09-24',
      args: ['--hosts', 'crm', '--clock', '2026-09-24T10:00:00Z'],
      matrix: { viewports: ['desktop'], schemes: ['light', 'dark'] },
      narrowed: false,
    },
    [
      {
        host: 'crm',
        hostKind: 'template',
        datasets: [
          { dataset: 'empty', applicable: true },
          { dataset: 'seeded', applicable: false, reason: 'no seed/' },
        ],
        console: 'host',
      },
    ],
    [
      base,
      {
        ...base,
        id: 'crm/empty/app/pages/home/default/desktop-dark',
        scheme: 'dark',
        darkApplied: true,
        files: ['captures/app/empty/pages/home/default/desktop-dark.png'],
        sha256: ['d1'],
      },
      {
        ...base,
        id: 'crm/empty/console/welcome/error/desktop-light',
        surface: 'console',
        scenario: 'welcome',
        item: undefined,
        state: 'error',
        route: '/',
        fault: 'source-500',
        faultKind: 'error',
        injected: { count: 3, byStatus: { '500': 3 }, paths: ['/api/admin/overview'] },
        source: { endpoint: '/api/admin/overview', components: ['kpi'] },
        files: ['captures/crm/console/empty/welcome/error/desktop-light.png'],
      },
    ]
  )

describe('renderIndex', () => {
  test('golden: header, hosts, the grid, the fault table, the tallies', () => {
    const text = renderIndex(threeShots())
    expect(text).toContain(
      '# Behaviour capture — `docs/user-stories/template-apps/crm/reviews/2026-10-13` — 2026-10-13'
    )
    expect(text).toContain('> Engine `deadbeef` (dirty)')
    expect(text).toContain('seeded (n/a: no seed/)')
    expect(text).toContain('## crm · empty · app')
    expect(text).toContain('| State | Route | desktop-light | desktop-dark |')
    expect(text).toContain(
      '| `pages/home/default` | `/` | ![crm/empty/app/pages/home/default/desktop-light](captures/app/empty/pages/home/default/desktop-light.png) | ![crm/empty/app/pages/home/default/desktop-dark](captures/app/empty/pages/home/default/desktop-dark.png) |'
    )
    expect(text).toContain('## Fault states')
    expect(text).toContain('| `/ ← /api/admin/overview` |')
    expect(text).toContain('Declared but not triggered: 0.')
    expect(text).toContain('## Invalid shots\n\nNone.')
    expect(text).toContain('| `crm` | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |')
  })

  test('links PNGs with image syntax ONLY, and never links a site path', () => {
    const text = renderIndex(threeShots())
    // Every `](` must belong to an image link.
    const links = [...text.matchAll(/(!?)\[[^\]]*\]\(([^)]*)\)/g)]
    expect(links.length).toBeGreaterThan(0)
    for (const [, bang, target] of links) {
      expect(bang).toBe('!')
      expect(target).toStartWith('captures/')
    }
  })

  test('is a function of the manifest alone: byte-identical on a second render', () => {
    const realNow = Date.now
    const first = renderIndex(threeShots())
    Date.now = () => 0
    try {
      expect(renderIndex(threeShots())).toBe(first)
    } finally {
      Date.now = realNow
    }
  })

  test('invalid and not-captured shots are listed, untriggered faults named', () => {
    const m = threeShots()
    const shots = m.shots.map((s) =>
      s.fault !== undefined
        ? {
            ...s,
            invalid: 'fault declared but never triggered | check the glob',
            injected: NO_INJECTION,
          }
        : s.scheme === 'dark'
          ? { ...s, files: [], degraded: 'boot failed', sha256: [] }
          : s
    )
    const text = renderIndex(buildManifest(m.header, m.hosts, shots))
    expect(text).toContain('declared, not triggered')
    expect(text).toContain('Declared but not triggered: 1.')
    expect(text).toContain('fault declared but never triggered \\| check the glob')
    expect(text).toContain(
      '## Not captured\n\n- `crm/empty/app/pages/home/default/desktop-dark` — boot failed'
    )
  })

  test('skipped shots are listed with their reason, apart from the failures', () => {
    const m = threeShots()
    const shots = m.shots.map((s) =>
      s.scheme === 'dark'
        ? { ...s, files: [], sha256: [], skipped: 'no seeded user holds role viewer on crm' }
        : s
    )
    const text = renderIndex(buildManifest(m.header, m.hosts, shots))
    expect(text).toContain(
      '## Skipped\n\n- `crm/empty/app/pages/home/default/desktop-dark` — skipped: no seeded user holds role viewer on crm'
    )
    expect(text).toContain('· 1 skipped ·')
  })

  test('server-fetched fault shots are listed as not applicable, never as invalid', () => {
    const m = threeShots()
    const shots = m.shots.map((s) =>
      s.fault !== undefined ? { ...s, files: [], sha256: [], notApplicable: 'server-fetched' } : s
    )
    const text = renderIndex(buildManifest(m.header, m.hosts, shots))
    expect(text).toContain('## Not applicable')
    expect(text).toContain('— server-fetched (`/api/admin/overview`)')
    expect(text).toContain('n/a (server-fetched)')
    expect(text).toContain('· 1 not applicable ·')
  })

  test('--diff-against adds a column comparing sha256 by id', () => {
    const before = threeShots()
    const after = buildManifest(
      before.header,
      before.hosts,
      before.shots.map((s) => (s.scheme === 'dark' ? { ...s, sha256: ['changed'] } : s))
    )
    const text = renderIndex(after, { diffAgainst: before })
    expect(text).toContain('| desktop-light | desktop-dark | vs 2026-10-13 |')
    expect(text).toContain('| changed 1/2 |')
  })
})
