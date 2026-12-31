/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SITE_CANARIES,
  censusNodeEnvReads,
  sitesIn,
  type AllowlistRow,
  type CensusSource,
} from './check-node-env-census'

const source = (path: string, text: string): CensusSource => ({ path, text })

const TREE: readonly CensusSource[] = [
  source(
    'src/infrastructure/cache.ts',
    "export const p = process.env['NODE_ENV'] === 'production'\n"
  ),
  source(
    'src/domain/clock.ts',
    "export const f = (env: E) => env['NODE_ENV'] === 'production' || isPublicOriginEnv(env)\n"
  ),
  source('src/cli/plain.ts', 'export const x = 1\n'),
]

const ROWS: readonly AllowlistRow[] = [
  { file: 'src/infrastructure/cache.ts', sites: 1, kind: 'not-security', reason: 'asset caching' },
  { file: 'src/domain/clock.ts', sites: 1, kind: 'tightener', reason: 'on top of the origin' },
]

describe('sitesIn', () => {
  test('finds every spelling the contract names', () => {
    const text = [
      "import { isProduction as checkIsProduction, getNodeEnv } from './env'",
      "const a = process.env['NODE_ENV']",
      'const b = Bun.env.NODE_ENV',
      'const { NODE_ENV } = process.env',
      'const c = getNodeEnv()',
      'const d = checkIsProduction()',
      'const e = input.isProductionEnv()',
      'const f = isProductionNodeEnv(a)',
    ].join('\n')
    expect(sitesIn(source('src/p.ts', text))).toEqual([2, 3, 4, 5, 6, 7, 8])
  })

  test('a comment, a string or a value passed on is not a read', () => {
    const text = [
      "import { isProduction } from './env'",
      '// NODE_ENV=production',
      "const line = '# NODE_ENV=production'",
      'const guard = { isProductionEnv: isProduction }',
    ].join('\n')
    expect(sitesIn(source('src/p.ts', text))).toEqual([])
  })

  test('the canaries hold', () => {
    for (const canary of SITE_CANARIES) {
      expect(sitesIn(canary.input).length > 0).toBe(canary.expect === 'flag')
    }
  })
})

describe('censusNodeEnvReads', () => {
  test('a reviewed tree is green', () => {
    expect(censusNodeEnvReads(TREE, ROWS).failures).toEqual([])
  })

  test('a read with no row fails', () => {
    const failures = censusNodeEnvReads(TREE, ROWS.slice(1)).failures
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('src/infrastructure/cache.ts:1: 1 NODE_ENV read(s) with no row')
  })

  test('one read more or fewer than the row reviewed fails', () => {
    const more = censusNodeEnvReads(
      [
        ...TREE.slice(1),
        source(
          'src/infrastructure/cache.ts',
          'const a = Bun.env.NODE_ENV\nconst b = Bun.env.NODE_ENV\n'
        ),
      ],
      ROWS
    ).failures
    expect(more[0]).toContain('the row reviewed 1')
    const fewer = censusNodeEnvReads(TREE, [{ ...ROWS[0]!, sites: 2 }, ROWS[1]!]).failures
    expect(fewer[0]).toContain('the row still counts 2')
  })

  test('a row whose file is gone, or no longer reads NODE_ENV, is stale', () => {
    const failures = censusNodeEnvReads(TREE, [
      ...ROWS,
      { file: 'src/gone.ts', sites: 1, kind: 'not-security', reason: 'a file now deleted' },
      { file: 'src/cli/plain.ts', sites: 1, kind: 'not-security', reason: 'used to read it' },
    ]).failures
    expect(failures).toEqual([
      'src/cli/plain.ts: stale row, the file no longer reads NODE_ENV — remove it',
      'src/gone.ts: stale row, the file no longer exists — remove it from scripts/baselines/node-env-reads.json',
    ])
  })

  test('a pending row names its owner, and only a pending row does', () => {
    const failures = censusNodeEnvReads(TREE, [
      { ...ROWS[0]!, kind: 'pending' },
      { ...ROWS[1]!, owner: 'someone' },
    ]).failures
    expect(failures).toEqual([
      'src/domain/clock.ts: only a pending row names an owner',
      'src/infrastructure/cache.ts: a pending row names the owner who drains it',
    ])
  })

  test('a row with an unknown kind or no reason fails', () => {
    const failures = censusNodeEnvReads(TREE, [
      { ...ROWS[0]!, kind: 'fine' as AllowlistRow['kind'] },
      { ...ROWS[1]!, reason: '' },
    ]).failures
    expect(failures.some((line) => line.includes('is not one of'))).toBe(true)
    expect(failures.some((line) => line.includes('carries no reason'))).toBe(true)
  })
})
