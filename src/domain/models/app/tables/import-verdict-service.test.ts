/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { judgeRows, type HeldRecord, type Holders, type JudgedRow } from './import-verdict-service'

const held = (
  id: string,
  values: Record<string, string>,
  unread: readonly string[] = []
): HeldRecord => ({
  id,
  values,
  unread: new Set(unread),
})

const row = (values: Record<string, string>): JudgedRow => ({
  values,
  recognisedBy: values['name'],
})

const judge = (rows: readonly JudgedRow[], records: readonly HeldRecord[]) => {
  const named = Object.groupBy(records, (record) => record.values['name'] ?? '')
  const holders = new Map<string, Holders>(
    Object.entries(named).map(([name, same = []]) => [name, { total: same.length, records: same }])
  )
  return judgeRows({ rows, alikeOf: () => records, holders })
}

describe('judgeRows', () => {
  test('a row whose every value a record holds is already here, whatever else it holds', () => {
    const records = [held('1', { name: 'Ana', email: 'ana@x.example', city: 'Lyon' })]
    expect(judge([row({ name: 'Ana', email: 'ana@x.example' })], records)).toEqual([
      { kind: 'already-here', id: '1' },
    ])
  })

  test('each record answers for one row: a line written twice is two records', () => {
    const line = { name: 'Taxi', amount: '12' }
    expect(judge([row(line), row(line)], [])).toEqual([{ kind: 'added' }, { kind: 'added' }])
    expect(judge([row(line), row(line)], [held('1', line)])).toEqual([
      { kind: 'already-here', id: '1' },
      { kind: 'added' },
    ])
    expect(judge([row(line), row(line)], [held('1', line), held('2', line)])).toEqual([
      { kind: 'already-here', id: '1' },
      { kind: 'already-here', id: '2' },
    ])
  })

  test('fills the empty fields of a recognised record only when nothing differs', () => {
    const records = [held('1', { name: 'Ana', city: 'Lyon' })]
    expect(judge([row({ name: 'Ana', city: 'Lyon', email: 'a@x.example' })], records)).toEqual([
      { kind: 'completed', id: '1', fills: ['email'] },
    ])
    expect(judge([row({ name: 'Ana', city: 'Paris', email: 'a@x.example' })], records)).toEqual([
      { kind: 'kept', id: '1', differs: ['city'] },
    ])
  })

  test('leaves out a row that could be several records, or that several rows could be', () => {
    const twins = [
      held('1', { name: 'Ana', city: 'Lyon' }),
      held('2', { name: 'Ana', city: 'Nice' }),
    ]
    expect(judge([row({ name: 'Ana', city: 'Paris' })], twins)).toEqual([
      { kind: 'left-out', reason: 'several-records', count: 2 },
    ])
    const one = [held('1', { name: 'Ana', city: 'Lyon' })]
    expect(
      judge([row({ name: 'Ana', city: 'Paris' }), row({ name: 'Ana', city: 'Nice' })], one)
    ).toEqual([
      { kind: 'left-out', reason: 'several-rows', count: 2 },
      { kind: 'left-out', reason: 'several-rows', count: 2 },
    ])
  })

  test('adds the second namesake of a file cut short after the first', () => {
    const first = { name: 'Marie', email: 'one@x.example' }
    const second = { name: 'Marie', email: 'two@x.example' }
    expect(judge([row(first), row(second)], [held('1', first)])).toEqual([
      { kind: 'already-here', id: '1' },
      { kind: 'added' },
    ])
  })

  test('never compares a value the reader may not read', () => {
    const records = [held('1', { name: 'Ana', salary: '100' }, ['salary'])]
    expect(judge([row({ name: 'Ana', salary: '100' })], records)).toEqual([
      { kind: 'kept', id: '1', differs: ['salary'] },
    ])
  })

  test('adds a row nothing recognises', () => {
    expect(judge([{ values: { city: 'Lyon' } }], [held('1', { name: 'Ana' })])).toEqual([
      { kind: 'added' },
    ])
  })
})
