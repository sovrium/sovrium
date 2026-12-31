/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SITE_CANARIES,
  VERDICT_PREDICATES,
  censusNoAuthDoors,
  sitesIn,
  type AllowlistRow,
  type CensusSource,
} from './check-no-auth-door-census'

const GRANT = 'src/domain/models/app/auth/anonymous-grant-service.ts'
const HELPER = 'src/domain/models/app/tables/gate-service.ts'

const source = (path: string, text: string): CensusSource => ({ path, text })

const TREE: readonly CensusSource[] = [
  source(GRANT, 'export const anonymousGrant = (app: A) => app.auth === undefined\n'),
  source(
    HELPER,
    "import { anonymousGrant } from '@/domain/models/app/auth/anonymous-grant-service'\nexport const gate = anonymousGrant\n"
  ),
  source(
    'src/presentation/api/list.ts',
    "import { anonymousGrant } from '@/domain/models/app/auth/anonymous-grant-service'\nexport const f = (app: A) => (!app.auth ? anonymousGrant(app) : true)\n"
  ),
  source(
    'src/presentation/render/rows.ts',
    "import { gate } from '@/domain/models/app/tables/gate-service'\nexport const g = (ctx: C) => (!ctx.app.auth ? gate(ctx.app) : 1)\n"
  ),
  source('src/cli/banner.ts', 'export const b = (app: A) => (app.auth !== undefined ? 1 : 0)\n'),
]

const ROWS: readonly AllowlistRow[] = [
  { file: GRANT, sites: 1, kind: 'routed', reason: 'the predicate itself' },
  { file: 'src/presentation/api/list.ts', sites: 1, kind: 'routed', reason: 'routed' },
  {
    file: 'src/presentation/render/rows.ts',
    sites: 1,
    kind: 'routed',
    reason: 'via the gate',
    via: HELPER,
  },
  { file: 'src/cli/banner.ts', sites: 1, kind: 'not-access', reason: 'banner' },
]

const withFile = (path: string, text: string): readonly CensusSource[] => [
  ...TREE.filter((s) => s.path !== path),
  source(path, text),
]

describe('sitesIn', () => {
  test('finds every form the brief names, and counts `!!x.auth` once', () => {
    const text = [
      'export const a = (app: A) => !app.auth',
      'export const b = (app: A) => app.auth === undefined',
      'export const c = (ctx: C) => !ctx.app.auth',
      'export const d = (app?: A) => app?.auth === undefined',
      'export const e = (validatedApp: A) => !!validatedApp.auth',
      'export const f = (scope: S) => null == scope.app.auth',
    ].join('\n')

    expect(sitesIn(source('src/x.ts', text))).toEqual([1, 2, 3, 4, 5, 6])
  })

  test('ignores an auth that is not the app’s, a nested property and text', () => {
    const text = [
      'export const a = (trigger: T) => trigger.auth === undefined',
      'export const b = (app: A) => !app.auth?.roles',
      'export const c = (app: A) => app.authority === undefined',
      '// if (!app.auth) return everything',
      "export const d = '!app.auth'",
    ].join('\n')

    expect(sitesIn(source('src/x.ts', text))).toEqual([])
  })

  test('finds the truthy form wherever the value is tested, and nowhere else', () => {
    const text = [
      'export const a = (app: A) => { if (app.auth) return gate() }',
      'export const b = (ctx: C) => (ctx.app.auth ? plan() : everything())',
      'export const c = (app: A) => app.auth && gate()',
      'export const d = (app: A) => app.auth || servesNoAuthVisitor(app)',
      'export const e = (app: A) => Boolean(app.auth)',
      'export const f = (app: A) => { if (x && app.auth) return gate() }',
      'export const g = (app: A) => app.auth ?? fallback',
      'export const h = (app: A) => ({ auth: app.auth })',
      'export const i = (app: A) => { const config = app?.auth; return config }',
      'export const j = (app: A) => x && app.auth',
      'export const k = (app: A) => app.auth?.roles ? 1 : 2',
    ].join('\n')

    expect(sitesIn(source('src/x.ts', text))).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  test('every canary reaches its declared verdict', () => {
    for (const canary of SITE_CANARIES) {
      expect({ name: canary.name, flagged: sitesIn(canary.input).length > 0 }).toEqual({
        name: canary.name,
        flagged: canary.expect === 'flag',
      })
    }
  })
})

describe('censusNoAuthDoors', () => {
  test('a tree whose every branch is a reviewed row is clean', () => {
    expect(censusNoAuthDoors(TREE, ROWS).failures).toEqual([])
  })

  test('a new branch in an unlisted file is reported with its line', () => {
    const tree = withFile('src/presentation/api/new.ts', 'export const n = (app: A) => !app.auth\n')

    expect(censusNoAuthDoors(tree, ROWS).failures).toEqual([
      'src/presentation/api/new.ts:1: 1 no-auth branch(es) with no row — route the decision through anonymousGrant, or add the site to the row with its kind and reason',
    ])
  })

  test('a second branch in a listed file is a review, one fewer is a row to lower', () => {
    const more = withFile(
      'src/cli/banner.ts',
      'export const b = (app: A) => (app.auth !== undefined ? 1 : 0)\nexport const c = (app: A) => !app.auth\n'
    )
    const fewer = withFile('src/cli/banner.ts', 'export const b = 1\n')

    expect(censusNoAuthDoors(more, ROWS).failures[0]).toContain(
      'src/cli/banner.ts:1,2: 2 no-auth branch(es), the row reviewed 1'
    )
    expect(censusNoAuthDoors(fewer, ROWS).failures).toEqual([
      'src/cli/banner.ts: stale row, the file holds no no-auth branch — remove it',
    ])
  })

  test('a row for a missing file is stale', () => {
    const rows = [
      ...ROWS,
      { file: 'src/gone.ts', sites: 1, kind: 'not-access' as const, reason: 'x' },
    ]

    expect(censusNoAuthDoors(TREE, rows).failures).toEqual([
      'src/gone.ts: stale row, the file no longer exists — remove it from scripts/baselines/no-auth-door-allowlist.json',
    ])
  })

  test('a routed row must name the predicate, or import a via module that does', () => {
    const unrouted = withFile(
      'src/presentation/api/list.ts',
      'export const f = (app: A) => !app.auth\n'
    )
    const viaNotImported = withFile(
      'src/presentation/render/rows.ts',
      'export const g = (ctx: C) => !ctx.app.auth\n'
    )

    expect(censusNoAuthDoors(unrouted, ROWS).failures).toEqual([
      'src/presentation/api/list.ts: a routed row whose file names none of anonymousGrant, servesNoAuthVisitor, isNoAuthVisitor, servesMountedOperator — route it, name a via module, or reclassify the row',
    ])
    expect(censusNoAuthDoors(viaNotImported, ROWS).failures).toEqual([
      `src/presentation/render/rows.ts: does not import its via ${HELPER}`,
    ])
  })

  test('a file naming only servesMountedOperator holds as routed, with no via', () => {
    const operatorOnly = withFile(
      'src/presentation/api/list.ts',
      "import { servesMountedOperator } from '@/domain/models/app/auth/anonymous-grant-service'\nexport const f = (app: A) => (!app.auth ? servesMountedOperator(app) : true)\n"
    )

    expect(censusNoAuthDoors(operatorOnly, ROWS).failures).toEqual([])
  })

  test('a row needs a known kind, a reason, a positive count, and via only when routed', () => {
    const rows: readonly AllowlistRow[] = [
      ...ROWS.filter((row) => row.file !== 'src/cli/banner.ts'),
      { file: 'src/cli/banner.ts', sites: 1, kind: 'other' as never, reason: ' ', via: GRANT },
    ]

    expect(censusNoAuthDoors(TREE, rows).failures).toEqual([
      'src/cli/banner.ts: kind "other" is not one of not-access, row-scoping, principal, routed, surface-rule, console-mount',
      'src/cli/banner.ts: only a routed row names a via module',
      'src/cli/banner.ts: the row carries no reason — say why the branch decides no access',
    ])
  })

  describe('a door asking a routing verdict', () => {
    const VERDICT = VERDICT_PREDICATES[0]?.module ?? ''
    const SCOPE = 'src/application/use-cases/search/record-search-scope.ts'
    const ROUTES = 'src/presentation/api/search/routes.ts'
    const verdictModule = (body: string): CensusSource =>
      source(
        VERDICT,
        "import { anonymousGrant } from './anonymous-grant-service'\n" +
          `export const judgeVisitorTableReadGrant = (t: T) => ${body}\n`
      )
    const scope = source(
      SCOPE,
      "import { judgeVisitorTableReadGrant } from '@/domain/models/app/auth/table-read-grant-service'\nexport const tableScanFor = (t: T) => judgeVisitorTableReadGrant(t)\n"
    )
    const routes = source(
      ROUTES,
      "import { tableScanFor } from '@/application/use-cases/search/record-search-scope'\nexport const r = (app: A) => (!app.auth ? tableScanFor(app) : 1)\n"
    )
    const rows: readonly AllowlistRow[] = [
      ...ROWS,
      { file: ROUTES, sites: 1, kind: 'routed', reason: 'via the scope', via: SCOPE },
    ]

    test('counts as naming the predicate while the verdict asks one', () => {
      const tree = [...TREE, verdictModule('anonymousGrant(t)'), scope, routes]
      expect(censusNoAuthDoors(tree, rows).failures).toEqual([])
    })

    test('a verdict that no longer asks a predicate fails, and lends the door nothing', () => {
      const tree = [...TREE, verdictModule('true'), scope, routes]
      const { failures } = censusNoAuthDoors(tree, rows)
      expect(failures).toContain(
        `${VERDICT}: the verdict judgeVisitorTableReadGrant names none of anonymousGrant, servesNoAuthVisitor, isNoAuthVisitor, servesMountedOperator — the doors asking it no longer route; fix it or drop it from VERDICT_PREDICATES`
      )
      expect(failures).toContain(
        `${ROUTES}: its via ${SCOPE} names none of anonymousGrant, servesNoAuthVisitor, isNoAuthVisitor, servesMountedOperator`
      )
    })

    test('a door asking NEITHER the verdict nor a predicate still fails', () => {
      const bareScope = source(SCOPE, 'export const tableScanFor = (t: T) => true\n')
      const tree = [...TREE, verdictModule('anonymousGrant(t)'), bareScope, routes]
      expect(censusNoAuthDoors(tree, rows).failures).toEqual([
        `${ROUTES}: its via ${SCOPE} names none of anonymousGrant, servesNoAuthVisitor, isNoAuthVisitor, servesMountedOperator, judgeVisitorTableReadGrant`,
      ])
    })

    test('without the verdict module the verdict lends nothing', () => {
      const { failures } = censusNoAuthDoors([...TREE, scope, routes], rows)
      expect(failures).toEqual([
        `${ROUTES}: its via ${SCOPE} names none of anonymousGrant, servesNoAuthVisitor, isNoAuthVisitor, servesMountedOperator`,
      ])
    })
  })

  test('a file listed twice is reported', () => {
    expect(censusNoAuthDoors(TREE, [...ROWS, ROWS[3] as AllowlistRow]).failures).toEqual([
      'src/cli/banner.ts: listed 2 times; one row per file',
    ])
  })
})
