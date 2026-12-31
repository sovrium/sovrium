/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { runCanaries } from '../lib/drift/canaries'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  CANARIES,
  censusDatabaseProxy,
  countersOf,
  isClean,
  resolveSpecifier,
  sitesIn,
  summarise,
  UNOWNED_SITES,
  unownedFailures,
  type CensusSource,
} from './check-database-proxy-census'

const source = (path: string, text: string): CensusSource => ({ path, text })

describe('resolveSpecifier', () => {
  test('maps the alias and relative paths onto repo-relative modules', () => {
    expect(resolveSpecifier('src/a/b.ts', '@/infrastructure/database')).toBe(
      'src/infrastructure/database'
    )
    expect(resolveSpecifier('src/infrastructure/database/repositories/x.ts', '../drizzle/db')).toBe(
      'src/infrastructure/database/drizzle/db'
    )
    expect(resolveSpecifier('src/a/b.ts', 'drizzle-orm')).toBeUndefined()
  })
})

describe('sitesIn', () => {
  test('counts a repository Live only in a file importing the proxy', () => {
    const over = sitesIn(
      source(
        'src/infrastructure/database/repositories/r.ts',
        "import { db } from '@/infrastructure/database'\nexport const RLive = Layer.succeed(RRepository, { all: () => db })\n"
      )
    )
    expect(over).toEqual({
      importsProxy: true,
      repositoryLives: [2],
      dialectReads: [],
      composesUnowned: false,
    })
    const migrated = sitesIn(
      source(
        'src/infrastructure/database/repositories/s.ts',
        "import { Database } from '@/infrastructure/database'\nexport const SLive = Layer.succeed(SRepository, {})\n"
      )
    )
    expect(migrated.repositoryLives).toEqual([])
  })

  test('a type-only import of db is not an importer', () => {
    expect(
      sitesIn(source('src/x.ts', "import type { db } from '@/infrastructure/database'\n"))
        .importsProxy
    ).toBe(false)
  })

  test('the canaries hold', () => {
    expect(() =>
      runCanaries('test', CANARIES, (input) => {
        const sites = sitesIn(input)
        return sites.importsProxy || sites.dialectReads.length > 0 || sites.composesUnowned
      })
    ).not.toThrow()
  })
})

describe('the census', () => {
  const tree: readonly CensusSource[] = [
    source(
      'src/infrastructure/database/drizzle/db-bun.ts',
      'export const isSqliteRuntime = () => true\nexport const db = isSqliteRuntime()\n'
    ),
    source(
      'src/infrastructure/database/a.ts',
      "import { db } from './drizzle/db'\nimport { isSqliteRuntime } from './unsupported-in-sqlite'\nexport const a = isSqliteRuntime() ? db : db\n"
    ),
    source(
      'src/presentation/api/h.ts',
      "import { isSqliteRuntime } from '@/infrastructure/database/unsupported-in-sqlite'\nexport const h = isSqliteRuntime()\n"
    ),
    source('src/cli/c.ts', "import { db } from '@/infrastructure/database'\nexport const c = db\n"),
  ]

  test('skips the layer files and splits the dialect reads by tree', () => {
    const counters = countersOf(censusDatabaseProxy(tree))
    expect(counters).toEqual({
      proxyImporters: 2,
      proxyImportersOutsideDatabaseTree: 1,
      repositoryLivesOverProxy: 0,
      dialectReadsOutsideDatabaseTree: 1,
      dialectReadFilesOutsideDatabaseTree: 1,
      dialectReadsInsideDatabaseTree: 1,
    })
    expect(summarise(counters)).toContain('2 file(s) import the module-level db')
    expect(isClean(counters)).toBe(false)
  })

  test('is clean only at zero on every counter', () => {
    expect(isClean(countersOf(censusDatabaseProxy([])))).toBe(true)
    expect(isClean(countersOf(censusDatabaseProxy([tree[2]!])))).toBe(false)
  })
})

const unowned = (path: string): CensusSource => ({
  path,
  text: "import { DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'\nexport const a = DatabaseUnownedLive\n",
})

describe('the unowned database', () => {
  const frozen = new Map([['src/infrastructure/server/a.ts', 'no-server' as const]])

  test('a frozen file passes, a new one fails', () => {
    const census = censusDatabaseProxy([
      unowned('src/infrastructure/server/a.ts'),
      unowned('src/infrastructure/server/b.ts'),
    ])
    expect(unownedFailures(census, frozen)).toEqual([
      'src/infrastructure/server/b.ts: composes the unowned database, and is not in UNOWNED_SITES',
    ])
  })

  test('a pure layer fails even when frozen', () => {
    const path = 'src/presentation/api/x.ts'
    const census = censusDatabaseProxy([unowned(path)])
    expect(unownedFailures(census, new Map([[path, 'no-server']]))[0]).toContain(
      'this layer never composes the unowned database'
    )
  })

  test('a frozen row that stopped composing it is stale', () => {
    expect(unownedFailures(censusDatabaseProxy([]), frozen)).toEqual([
      'src/infrastructure/server/a.ts: no longer composes the unowned database; remove its UNOWNED_SITES row',
    ])
  })

  test('a type-only import composes nothing', () => {
    const census = censusDatabaseProxy([
      {
        path: 'src/infrastructure/server/c.ts',
        text: "import { type DatabaseUnownedLive } from '@/infrastructure/database/drizzle/layer'\n",
      },
    ])
    expect(census.size).toBe(0)
  })

  /**
   * The frozen files alone. That NO OTHER file composes it takes reading all of
   * `src/`, which is the enforcing check's own run (`runDatabaseProxyCensus`, in
   * the Global Drift Check): done again here it was some 9,600 files for a second
   * copy of that verdict, and past the test's time limit on a loaded machine.
   */
  test('every frozen file still composes it, in a layer that may', () => {
    const sources = [...UNOWNED_SITES.keys()].map((path) =>
      source(path, readFileSync(join(REPO_ROOT, path), 'utf8'))
    )
    expect(sources.length).toBeGreaterThan(0)
    expect(unownedFailures(censusDatabaseProxy(sources))).toEqual([])
  })
})
