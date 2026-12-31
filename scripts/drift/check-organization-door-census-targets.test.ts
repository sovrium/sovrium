/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import { readDoorSources } from './check-organization-door-census-doors'
import {
  LIMITED_ANOTHER_WAY,
  TARGET_CANARIES,
  censusTargets,
  probeTargets,
  runTargetCensus,
  type LimitedRow,
} from './check-organization-door-census-targets'

const PROBE = 'src/infrastructure/database/table-queries/probe.ts'
const LIMIT = '${andWritableWithinReach(d, t)}'
const TARGET = '${tenantTarget(d, t)}'
const write = (statement: string): string => `const w = (d, t, id) => sql\`${statement}\`\n`

/** A function body deleting through two consts, the second one `within`. */
const deletes = (within: string): string =>
  `{ const target = tenantTarget(d, t); const within = ${within}; return sql\`DELETE FROM \${target} WHERE id = 1\${within}\` }`

const censusOf = (text: string, reviewed: Readonly<Record<string, LimitedRow>> = {}) =>
  censusTargets(probeTargets(text, reviewed))
const failuresOf = (...args: Parameters<typeof censusOf>): string =>
  censusOf(...args).failures.join('\n')

describe('Organization Door Census, part E', () => {
  for (const canary of TARGET_CANARIES) {
    test(`${canary.expect === 'flag' ? 'reports' : 'accepts'} ${canary.name}`, () => {
      expect(censusTargets(canary.input).failures.length > 0).toBe(canary.expect === 'flag')
    })
  }

  test('says which statement, and what is wrong with its limit', () => {
    expect(failuresOf(write(`UPDATE ${TARGET} SET a = 1 WHERE id = \${id}`))).toBe(
      `${PROBE}#w (line 2): the statement carries no andWritableWithinReach(d, t)`
    )
    expect(failuresOf(write(`DELETE FROM ${TARGET} RETURNING id${LIMIT}`))).toContain(
      'outside its WHERE'
    )
  })
})

describe('where a limit counts', () => {
  test('after a list in parentheses, and before what the statement answers', () => {
    expect(
      failuresOf(
        write(`UPDATE ${TARGET} SET a = 1 WHERE id IN (\${ids})\${guard}${LIMIT} RETURNING *`)
      )
    ).toBe('')
  })

  test('an OR after it counts as well as one before it', () => {
    expect(
      failuresOf(write(`DELETE FROM ${TARGET} WHERE id = \${id}${LIMIT} OR a = \${b}`))
    ).toContain('beside an OR')
  })

  test('the limit of a read holds a read, and never a write', () => {
    const read = '${andWithinReach(d, t)}'
    expect(failuresOf(write(`SELECT id FROM ${TARGET} WHERE id = \${id}${read}`))).toBe('')
    expect(failuresOf(write(`DELETE FROM ${TARGET} WHERE id = \${id}${read}`))).toContain(
      'carries no'
    )
  })

  test('a limit chosen at run time is refused', () => {
    expect(
      failuresOf(
        write(
          `DELETE FROM ${TARGET} WHERE id = \${id}\${staff ? sql\`\` : andWritableWithinReach(d, t)}`
        )
      )
    ).toContain('carries no')
  })

  test('of two consts of one name, the one in scope', () => {
    const text = `const a = (d, t) => ${deletes('andWritableWithinReach(d, t)')}\nconst b = (d, t) => ${deletes('sql``')}\n`
    expect(censusOf(text).failures).toEqual([
      `${PROBE}#b (line 3): the statement carries no andWritableWithinReach(d, t)`,
    ])
  })
})

describe('what is limited another way', () => {
  const INSERT = `INSERT INTO ${TARGET} (a) VALUES (\${v})`
  const row = { verb: 'insert', sites: 1, reason: 'x', by: `${PROBE}#build` } as const
  const build = 'const build = (d, t) => ({ ...organizationOfNewRow(d, t) })\n'

  test('an INSERT whose row is built by a function naming the organisation', () => {
    expect(failuresOf(`${write(INSERT)}${build}`, { [`${PROBE}#w`]: row })).toBe('')
  })

  test('not when that function stops naming it', () => {
    expect(
      failuresOf(`${write(INSERT)}const build = (d, t) => ({})\n`, { [`${PROBE}#w`]: row })
    ).toContain('calls no organizationOfNewRow')
  })

  test('nor when the INSERT may overwrite a record: that is a write', () => {
    const upsert = `${INSERT} ON CONFLICT (id) DO UPDATE SET a = 1`
    expect(failuresOf(`${write(upsert)}${build}`, { [`${PROBE}#w`]: row })).toContain(
      'carries no andWritableWithinReach(d, t)'
    )
    expect(failuresOf(write(`${upsert} WHERE id = \${id}${LIMIT}`))).toBe('')
  })

  test('a second statement of a listed function, or a row over nothing', () => {
    const twice = `const w = (d, t, v) => [sql\`${INSERT}\`, sql\`${INSERT}\`]\n${build}`
    expect(failuresOf(twice, { [`${PROBE}#w`]: row })).toContain('and 2 are: judge each')
    expect(failuresOf(build, { [`${PROBE}#w`]: row })).toContain('remove the row')
  })
})

describe('a use this reading cannot place', () => {
  test('renamed on import, or passed as a value', () => {
    const input = { path: PROBE, text: '' }
    const failures = (text: string): number =>
      censusTargets({ sources: [{ ...input, text }], reviewed: {} }).failures.length
    expect(failures("import { tenantTarget as named } from './x'\n")).toBe(1)
    expect(failures('const all = tables.map(tenantTarget)\n')).toBe(1)
  })

  test('a const that also goes somewhere else', () => {
    expect(
      failuresOf(
        `const w = (d, t, id) => { const target = tenantTarget(d, t); hand(target); return sql\`DELETE FROM \${target} WHERE id = \${id}${LIMIT}\` }\n`
      )
    ).toContain('its statement is not read')
  })
})

describe('on the real tree', () => {
  const sources = readDoorSources(REPO_ROOT)

  test('every write carries its limit, and each one is missed when it is taken out', () => {
    expect(runTargetCensus(sources).failures).toEqual([])
    const unlimited = sources.map((source) => ({
      ...source,
      text: source.text.replace(/\$\{(?:within|andWritableWithinReach\([^)]*\))\}/g, ''),
    }))
    const { sites } = censusTargets({ sources: unlimited, reviewed: LIMITED_ANOTHER_WAY })
    const writes = sites.filter(({ verb }) => verb === 'write')
    expect(writes.length).toBeGreaterThan(0)
    expect(writes.filter(({ missing }) => missing === undefined)).toEqual([])
  })
})
