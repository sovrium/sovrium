/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  expandHost,
  faultFilter,
  keepShots,
  orderedScenarios,
  rolesToSignIn,
  routeKindOfSlug,
  globToRegExp,
  itemSlugOf,
  shotsOf,
  VIEWPORTS,
  type ExpandInput,
  type HostScenarios,
} from './matrix'
import { decodeScenarioFile } from './scenario-schema'

const source = (kind: 'app' | 'console', scenarios: readonly unknown[]): HostScenarios => ({
  kind,
  file: decodeScenarioFile(
    {
      matrix: { viewports: ['desktop', 'tablet', 'mobile'], schemes: ['light', 'dark'] },
      scenarios,
    },
    'test.json'
  ),
})

const pages = {
  id: 'pages',
  as: 'anonymous',
  forEach: 'appPages',
  steps: [{ shot: { state: 'default', mode: 'full' } }],
}

const input = (over: Partial<ExpandInput>): ExpandInput => ({
  host: 'crm',
  dataset: 'empty',
  sources: [source('app', [pages])],
  items: { appPages: [{ slug: 'home', path: '/' }] },
  ...over,
})

describe('VIEWPORTS', () => {
  test('the three viewports of the plan', () => {
    expect(VIEWPORTS.desktop).toMatchObject({ width: 1440, height: 900, dpr: 2, isMobile: false })
    expect(VIEWPORTS.tablet).toMatchObject({ width: 1024, height: 768, dpr: 1 })
    expect(VIEWPORTS.mobile).toMatchObject({
      width: 390,
      height: 844,
      isMobile: true,
      hasTouch: true,
    })
  })
})

describe('expandHost', () => {
  test('six cells per happy shot, in viewport then scheme order, deterministic ids', () => {
    const shots = shotsOf(expandHost(input({})))
    expect(shots.map((s) => s.id)).toEqual([
      'crm/empty/app/pages/home/default/desktop-light',
      'crm/empty/app/pages/home/default/desktop-dark',
      'crm/empty/app/pages/home/default/tablet-light',
      'crm/empty/app/pages/home/default/tablet-dark',
      'crm/empty/app/pages/home/default/mobile-light',
      'crm/empty/app/pages/home/default/mobile-dark',
    ])
    expect(shots[0]?.route).toBe('/')
  })

  test('a forEach item opens with an implicit goto', () => {
    const cell = expandHost(input({})).units[0]
    expect(cell?.kind === 'cell' && cell.steps[0]).toEqual({ kind: 'goto', path: '/' })
  })

  test('fault shots take the fault matrix; only intersects the scenario matrix', () => {
    const scenario = {
      id: 'welcome',
      as: 'admin',
      steps: [
        { goto: { path: '/' } },
        { shot: { state: 'default', mode: 'viewport' } },
        { intercept: { match: '**/api/admin/overview', status: 500 } },
        { goto: { path: '/' } },
        { shot: { state: 'error', mode: 'viewport', fault: 'source-500' } },
        {
          shot: {
            state: 'error-mobile',
            mode: 'viewport',
            fault: 'source-500',
            only: { viewports: ['mobile'], schemes: ['light'] },
          },
        },
      ],
    }
    const shots = shotsOf(expandHost(input({ sources: [source('console', [scenario])] })))
    const ids = shots.map((s) => s.id)
    expect(ids.filter((id) => id.includes('/default/'))).toHaveLength(6)
    expect(ids.filter((id) => id.includes('/error/'))).toEqual([
      'crm/empty/console/welcome/error/desktop-light',
    ])
    expect(ids.filter((id) => id.includes('/error-mobile/'))).toEqual([
      'crm/empty/console/welcome/error-mobile/mobile-light',
    ])
    expect(shots.find((s) => s.state === 'error')?.faultKind).toBe('error')
    expect(
      shotsOf(
        expandHost(input({ sources: [source('console', [scenario])], faultMatrixAll: true }))
      ).filter((s) => s.state === 'error')
    ).toHaveLength(6)
  })

  test('the cell takes every shot it owns, and walks past the rest', () => {
    const scenario = {
      id: 'w',
      as: 'admin',
      steps: [
        { goto: { path: '/' } },
        { shot: { state: 'a', mode: 'viewport' } },
        { shot: { state: 'b', mode: 'viewport', only: { viewports: ['desktop'] } } },
      ],
    }
    const units = expandHost(input({ sources: [source('console', [scenario])] })).units
    const desktopLight = units.find(
      (u) => u.kind === 'cell' && u.viewport.name === 'desktop' && u.scheme === 'light'
    )
    const mobile = units.find((u) => u.kind === 'cell' && u.viewport.name === 'mobile')
    expect(desktopLight?.kind === 'cell' && desktopLight.shots.map((s) => s.state)).toEqual([
      'a',
      'b',
    ])
    expect(mobile?.kind === 'cell' && mobile.shots.map((s) => s.state)).toEqual(['a'])
  })

  test('setup is emitted once, before its cells', () => {
    const scenario = {
      id: 'runs',
      as: 'admin',
      setup: [{ request: { method: 'POST', path: '/api/x' } }],
      steps: [{ goto: { path: '/runs' } }, { shot: { state: 'a', mode: 'full' } }],
    }
    const units = expandHost(input({ sources: [source('console', [scenario])] })).units
    expect(units.filter((u) => u.kind === 'setup')).toHaveLength(1)
    expect(units[0]?.kind).toBe('setup')
    expect(units).toHaveLength(7)
  })

  test('repeatSideEffects replays the setup inside every cell instead', () => {
    const scenario = {
      id: 'runs',
      as: 'admin',
      repeatSideEffects: true,
      setup: [{ request: { method: 'POST', path: '/api/x' } }],
      steps: [{ goto: { path: '/runs' } }, { shot: { state: 'a', mode: 'full' } }],
    }
    const units = expandHost(input({ sources: [source('console', [scenario])] })).units
    expect(units.filter((u) => u.kind === 'setup')).toHaveLength(0)
    expect(units).toHaveLength(6)
    expect(units[0]?.kind === 'cell' && units[0].steps[0]?.kind).toBe('request')
  })

  test('the command line narrows, and --only filters by id glob', () => {
    expect(
      shotsOf(expandHost(input({ narrow: { viewports: ['mobile'], schemes: ['dark'] } }))).map(
        (s) => s.id
      )
    ).toEqual(['crm/empty/app/pages/home/default/mobile-dark'])
    expect(
      shotsOf(expandHost(input({ only: ['crm/*/app/**/desktop-*'] }))).map((s) => s.id)
    ).toHaveLength(2)
    expect(expandHost(input({ only: ['nothing/**'] })).units).toEqual([])
  })

  test('the anonymous console scenario is the auth surface; anyone else, console', () => {
    const login = {
      id: 'login',
      as: 'anonymous',
      steps: [{ goto: { path: '/login' } }, { shot: { state: 'default', mode: 'viewport' } }],
    }
    expect(shotsOf(expandHost(input({ sources: [source('console', [login])] })))[0]?.surface).toBe(
      'auth'
    )
  })

  test('an unresolved forEach is skipped with a reason; a dataset filter applies', () => {
    const expansion = expandHost(input({ items: {} }))
    expect(expansion.units).toEqual([])
    expect(expansion.skipped[0]?.reason).toContain('appPages is not resolved for crm')
    const seededOnly = { ...pages, datasets: ['seeded'] }
    expect(expandHost(input({ sources: [source('app', [seededOnly])] })).units).toEqual([])
  })

  test('two items with one slug, or two shots on one id, throw', () => {
    expect(() =>
      expandHost(
        input({
          items: {
            appPages: [
              { slug: 'a-b', path: '/a-b' },
              { slug: 'a-b', path: '/a/b' },
            ],
          },
        })
      )
    ).toThrow('share the slug `a-b`')
    expect(() =>
      expandHost(input({ sources: [source('app', [pages]), source('app', [pages])] }))
    ).toThrow('same id')
  })

  test('--dpr overrides every viewport', () => {
    const cells = expandHost(input({ dpr: 1 })).units
    expect(cells.every((u) => u.kind === 'cell' && u.dpr === 1)).toBe(true)
  })
})

describe('forEach: consoleSources', () => {
  const template = {
    id: 'sources',
    as: 'admin',
    forEach: 'consoleSources',
    faults: ['source-500', 'source-loading'],
    steps: [{ shot: { state: 'fault', mode: 'viewport' } }],
  }
  const items = {
    consoleSources: [
      {
        slug: 'users--admin-users',
        path: '/users',
        source: {
          endpoint: '/api/admin/users',
          glob: '**/api/admin/users*',
          components: ['data-table'],
          rowsKey: 'users',
        },
      },
    ],
  }

  test('one cell per (pair, preset), intercept before the navigation, shot named after the preset', () => {
    const units = expandHost(input({ sources: [source('console', [template])], items })).units
    expect(units).toHaveLength(2)
    const first = units[0]
    expect(first?.kind === 'cell' && first.steps.map((s) => s.kind)).toEqual([
      'intercept',
      'goto',
      'shot',
    ])
    const jobs = shotsOf(expandHost(input({ sources: [source('console', [template])], items })))
    expect(jobs.map((j) => j.id)).toEqual([
      'crm/empty/console/sources/users--admin-users/source-500/desktop-light',
      'crm/empty/console/sources/users--admin-users/source-loading/desktop-light',
    ])
    expect(jobs[0]).toMatchObject({
      fault: 'source-500',
      faultKind: 'error',
      source: { endpoint: '/api/admin/users', components: ['data-table'] },
    })
    expect(jobs[1]?.faultKind).toBe('loading')
  })
})

const routesWalkScenario = (forEach: unknown) => ({
  id: 'routes',
  as: 'admin',
  forEach,
  matrix: { viewports: ['desktop'], schemes: ['light'] },
  steps: [{ shot: { state: 'default', mode: 'full' } }],
})

describe('forEach consoleRoutes include', () => {
  const routes = {
    consoleRoutes: [
      ...[
        '/design-system',
        '/design-system/foundations',
        '/design-system/brand',
        '/design-system/voice',
        '/design-system/components',
        '/users',
      ].map((path) => ({ slug: itemSlugOf(path), path })),
      ...['hero', 'pricing'].map((c) => ({
        slug: `design-system-components-${c}`,
        path: `/design-system/components/${c}`,
        routeKind: 'components' as const,
      })),
    ],
  }
  const count = (forEach: unknown) =>
    shotsOf(
      expandHost(
        input({ sources: [source('console', [routesWalkScenario(forEach)])], items: routes })
      )
    ).length

  test('static only → the 5 design-system index pages + the other static pages', () => {
    expect(count({ consoleRoutes: { include: ['static'] } })).toBe(5 + 1)
  })

  test('components → every host component; the bare form walks everything', () => {
    expect(count({ consoleRoutes: { include: ['components'] } })).toBe(2)
    expect(count('consoleRoutes')).toBe(6 + 2)
  })

  // The `kit` part went with the console's UI kit: naming it is now an error,
  // never a walk that silently expands to nothing.
  test('the removed kit part no longer decodes', () => {
    expect(() => count({ consoleRoutes: { include: ['kit'] } })).toThrow()
  })
})

describe('routeKindOfSlug', () => {
  test('reads the walk part off an item slug', () => {
    expect(routeKindOfSlug('design-system-components')).toBe('static')
    expect(routeKindOfSlug('design-system-components-hero')).toBe('components')
    // A deleted per-type UI-kit page reads as static, so its old records orphan.
    expect(routeKindOfSlug('design-system-ui-kit-button')).toBe('static')
  })
})

describe('orderedScenarios', () => {
  test('console before-app, then the app, then console after-app; file order within', () => {
    const shot = { steps: [{ goto: { path: '/' } }, { shot: { state: 'a', mode: 'full' } }] }
    const ordered = orderedScenarios([
      source('app', [{ id: 'app-1', as: 'anonymous', ...shot }]),
      source('console', [
        { id: 'late', as: 'admin', phase: 'after-app', ...shot },
        { id: 'quiet', as: 'admin', ...shot },
      ]),
    ])
    expect(ordered.map((e) => e.scenario.id)).toEqual(['quiet', 'app-1', 'late'])
  })
})

describe('keepShots + faultFilter', () => {
  const scenario = {
    id: 'w',
    as: 'admin',
    setup: [{ request: { method: 'POST', path: '/api/x' } }],
    steps: [
      { goto: { path: '/' } },
      { intercept: { match: '**/api/admin/overview', status: 500 } },
      { shot: { state: 'error', mode: 'viewport', fault: 'source-500' } },
    ],
  }
  const expansion = expandHost(input({ sources: [source('console', [scenario])] }))

  test('--faults none drops the fault shots, their cells and the orphaned setup', () => {
    const kept = keepShots(expansion, faultFilter('none'))
    expect(kept.units).toEqual([])
  })

  test('a fault list keeps the named faults; all keeps everything', () => {
    expect(shotsOf(keepShots(expansion, faultFilter(['source-500'])))).toHaveLength(1)
    expect(shotsOf(keepShots(expansion, faultFilter(['source-404'])))).toHaveLength(0)
    expect(keepShots(expansion, faultFilter('all')).units).toHaveLength(2)
    expect(faultFilter('none')(shotsOf(expandHost(input({})))[0] as never)).toBe(true)
  })
})

describe('helpers', () => {
  test('itemSlugOf and globToRegExp', () => {
    expect(itemSlugOf('/')).toBe('home')
    expect(itemSlugOf('/blog/:slug')).toBe('blog-slug')
    expect(globToRegExp('a/*/c').test('a/b/c')).toBe(true)
    expect(globToRegExp('a/*/c').test('a/b/x/c')).toBe(false)
    expect(globToRegExp('a/**').test('a/b/x/c')).toBe(true)
    expect(globToRegExp('a.b').test('axb')).toBe(false)
  })
})

describe('rolesToSignIn', () => {
  test('adds admin for the catalogue pre-pass even when no admin scenario is left', () => {
    expect(rolesToSignIn({ unitRoles: ['viewer'], exploreRoles: [], needsAdmin: true })).toEqual([
      'viewer',
      'admin',
    ])
    expect(rolesToSignIn({ unitRoles: ['viewer'], exploreRoles: [], needsAdmin: false })).toEqual([
      'viewer',
    ])
    expect(
      rolesToSignIn({ unitRoles: ['admin', 'member'], exploreRoles: ['member'], needsAdmin: true })
    ).toEqual(['admin', 'member'])
  })
})
