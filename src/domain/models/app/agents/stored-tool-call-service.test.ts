/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  rowCountOf,
  storedToolCalls,
  withTableLabels,
  withToolLabels,
} from './stored-tool-call-service'

describe('rowCountOf', () => {
  test('counts the records a list answered', () => {
    expect(rowCountOf(JSON.stringify({ record: { id: 1 }, records: [{}, {}, {}] }))).toBe(3)
  })

  test('counts a single record as one row', () => {
    expect(rowCountOf(JSON.stringify({ record: { id: 1 } }))).toBe(1)
  })

  test('counts a bare list', () => {
    expect(rowCountOf('[{"id":1},{"id":2}]')).toBe(2)
  })

  test('answers nothing for a result that holds no rows', () => {
    expect(rowCountOf(JSON.stringify({ count: 12 }))).toBeUndefined()
    expect(rowCountOf('Error: permission denied.')).toBeUndefined()
  })
})

describe('storedToolCalls', () => {
  test('keeps what ran, how it ended, where and how many rows — never the result', () => {
    const stored = storedToolCalls([
      {
        id: 'call_1',
        name: 'record.list',
        outcome: 'ok',
        table: 'tickets',
        content: JSON.stringify({ records: [{ title: 'Printer jams' }, { title: 'VPN' }] }),
      },
    ])
    expect(stored).toEqual([
      { id: 'call_1', name: 'record.list', outcome: 'ok', table: 'tickets', rowCount: 2 },
    ])
    expect(JSON.stringify(stored)).not.toContain('Printer jams')
  })

  test('omits the table and the row count a call does not have', () => {
    expect(
      storedToolCalls([{ id: 'c', name: 'record.list', outcome: 'denied', content: 'Error' }])
    ).toEqual([{ id: 'c', name: 'record.list', outcome: 'denied' }])
  })
})

const labelOf = (table: string) => (table === 'orders' ? 'Orders' : undefined)

describe('withTableLabels', () => {
  test('labels each call that names a declared table', () => {
    expect(
      withTableLabels([{ name: 'record.list', table: 'orders' }, { name: 'ask_user' }], labelOf)
    ).toEqual([
      { name: 'record.list', table: 'orders', tableLabel: 'Orders' },
      { name: 'ask_user' },
    ])
  })

  test('leaves an undeclared table and a value that is not a list as stored', () => {
    expect(withTableLabels([{ table: 'gone' }], labelOf)).toEqual([{ table: 'gone' }])
    expect(withTableLabels(null, labelOf)).toBeNull()
  })
})

/** Names the one server-run step and leaves every other call as stored. */
const chatOnly = (name: string): string | undefined =>
  name === 'chat.query' ? 'Record query' : undefined

describe('withToolLabels', () => {
  test('labels the calls the labeller names, and keeps every stored name', () => {
    expect(withToolLabels([{ name: 'chat.query' }, { name: 'record.list' }], chatOnly)).toEqual([
      { name: 'chat.query', toolLabel: 'Record query' },
      { name: 'record.list' },
    ])
  })

  test('passes a payload that is not a list through untouched', () => {
    expect(withToolLabels(null, chatOnly)).toBeNull()
    expect(withToolLabels({ name: 'chat.query' }, chatOnly)).toEqual({ name: 'chat.query' })
  })
})
