/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  WRITER_CANARIES,
  censusWriters,
  probeWriters,
  runWriterCensus,
  type WritersFile,
} from './check-organization-door-census-writers'
import type { DoorSource } from '../lib/drift/organization-door-reach'

const PROBE = 'src/infrastructure/database/probe.ts'
const BARE = 'const w = () => db.insert(runs).values({ id })\n'
const HANDED = 'const w = (row) => db.insert(runs).values(row)\n'

const censusOf = (text: string, file: Partial<WritersFile> = {}, others: DoorSource[] = []) =>
  censusWriters(probeWriters(text, file, others))
const filingOf = (text: string, others: DoorSource[] = []): readonly string[] =>
  censusOf(text, {}, others).sites.map((site) => site.filing)
const failuresOf = (text: string, file: Partial<WritersFile>, others: DoorSource[] = []): string =>
  censusOf(text, file, others).failures.join('\n')

const statement = (columns: string, values = '${id}'): string =>
  `const w = sql\`INSERT INTO system.runs (id${columns}) VALUES (${values})\`\n`

const one = { table: 'system.runs', sites: 1 }
const builder = (text: string): DoorSource => ({
  path: 'src/infrastructure/database/builder.ts',
  text,
})

describe('Organization Door Census, part D', () => {
  for (const canary of WRITER_CANARIES) {
    test(`${canary.expect === 'flag' ? 'reports' : 'accepts'} ${canary.name}`, () => {
      expect(censusWriters(canary.input).failures.length > 0).toBe(canary.expect === 'flag')
    })
  }
})

describe('how a row says whose it is', () => {
  test('through a helper, spread, imported under another name or in a conditional', () => {
    expect(
      filingOf('const w = () => db.insert(runs).values({ id, ...organizationOfOwnedRow(d) })\n')
    ).toEqual(['helper'])
    expect(
      filingOf(
        'const w = (row) => db.insert(runs).values(row === undefined ? { id } : { ...organizationBesideRecord(d, t) })\n'
      )
    ).toEqual(['helper'])
  })

  test('by the column, set or spread in when there is one', () => {
    expect(filingOf('const w = () => db.insert(runs).values({ organizationId: x })\n')).toEqual([
      'named',
    ])
    expect(
      filingOf(
        'const w = () => db.insert(runs).values({ id, ...(x === undefined ? {} : { organizationId: x }) })\n'
      )
    ).toEqual(['named'])
  })

  test('in the module that builds the row', () => {
    const text =
      "import { rowOf } from './builder'\nconst w = (one) => db.insert(runs).values(rowOf(one))\n"
    expect(
      filingOf(text, [builder('export const rowOf = (one) => ({ organizationId: one.org })\n')])
    ).toEqual(['named'])
    expect(filingOf(text, [builder('export const rowOf = (one) => ({ id: one.id })\n')])).toEqual([
      'absent',
    ])
  })

  test('of two rows of one name, the one in scope', () => {
    expect(
      filingOf(
        'const a = () => { const row = { organizationId }; return row }\nconst w = () => { const row = { id }; return db.insert(runs).values(row) }\n'
      )
    ).toEqual(['absent'])
  })

  test('among the columns of a statement, and not among its values', () => {
    expect(filingOf(statement(', organization_id'))).toEqual(['named'])
    expect(
      filingOf(`const column = sql\`, organization_id\`
${statement('${column}')}`)
    ).toEqual(['named'])
    expect(filingOf(statement('', '${organizationColumnSql(x).value}'))).toEqual(['absent'])
  })

  test('a table by its bare name, and one this reading does not follow', () => {
    const text = 'const w = sql`INSERT INTO system_runs (id) VALUES (1)`\n'
    expect(filingOf(text)).toEqual(['absent'])
    expect(censusOf('const w = (t) => db.insert(t).values({ id })\n')).toMatchObject({
      sites: [],
      unread: 1,
    })
  })
})

describe('the lists', () => {
  test('excuse a row of nobody, and a row another module builds', () => {
    expect(failuresOf(BARE, { nobody: { [PROBE]: { ...one, reason: 'x' } } })).toBe('')
    const handed = { handed: { [PROBE]: { ...one, builtBy: builder('').path } } }
    expect(failuresOf(HANDED, handed, [builder('const r = { organizationId }\n')])).toBe('')
    expect(failuresOf(HANDED, handed, [builder('const r = { id }\n')])).toContain(
      'which names no organisation'
    )
  })

  test('are for one kind of row each', () => {
    expect(failuresOf(HANDED, { nobody: { [PROBE]: { ...one, reason: 'x' } } })).toContain(
      'nobody for 1 INSERT(s) into system.runs, and 0 are'
    )
  })

  test('drop a table written here again', () => {
    expect(
      failuresOf('const w = () => db.insert(runs).values({ organizationId })\n', {
        writtenElsewhere: { 'system.runs': 'x' },
      })
    ).toContain('and no longer is: remove it')
  })
})

test('a tree it reads nothing of throws', () => {
  expect(() => runWriterCensus({ sources: [], objects: new Map(), columns: new Map() })).toThrow(
    'below the floor'
  )
})
