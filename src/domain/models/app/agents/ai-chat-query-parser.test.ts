/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseQueryIntent, type QueryTable } from './ai-chat-query-parser'

const tickets: QueryTable = {
  name: 'tickets',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'status', type: 'single-select', options: ['open', 'closed'] },
    { name: 'priority', type: 'single-select', options: ['low', 'high'] },
  ],
}

const orders: QueryTable = {
  name: 'orders',
  fields: [
    { name: 'customer_name', type: 'single-line-text' },
    { name: 'total', type: 'number' },
  ],
}

const adminLogs: QueryTable = {
  name: 'admin-logs',
  fields: [{ name: 'event', type: 'single-line-text' }],
}

describe('parseQueryIntent', () => {
  test('returns undefined for a non-query message', () => {
    expect(parseQueryIntent('Create a new ticket', [tickets])).toBeUndefined()
  })

  test('returns undefined when no table is referenced', () => {
    expect(parseQueryIntent('How many widgets?', [tickets])).toBeUndefined()
  })

  test('parses a count query with a single-select option filter', () => {
    const intent = parseQueryIntent('How many open tickets are there?', [tickets])
    expect(intent?.aggregate).toBe('count')
    expect(intent?.table).toBe('tickets')
    expect(intent?.filter).toEqual({ column: 'status', value: 'open' })
  })

  test('parses a top-N list query with a sort column', () => {
    const intent = parseQueryIntent('Show top 10 orders by total', [orders])
    expect(intent?.aggregate).toBe('list')
    expect(intent?.table).toBe('orders')
    expect(intent?.limit).toBe(10)
    expect(intent?.sortColumn).toBe('total')
  })

  test('parses an average aggregate over a numeric column', () => {
    const intent = parseQueryIntent("What's the average order total?", [orders])
    expect(intent?.aggregate).toBe('avg')
    expect(intent?.aggregateColumn).toBe('total')
  })

  test('parses a sum aggregate with a free-text entity filter', () => {
    const intent = parseQueryIntent("What's the total order value for Acme Corp?", [orders])
    expect(intent?.aggregate).toBe('sum')
    expect(intent?.aggregateColumn).toBe('total')
    expect(intent?.filter).toEqual({ column: 'customer_name', value: 'Acme Corp' })
  })

  test('skips a single sentence-start stop word when guessing a text filter', () => {
    const intent = parseQueryIntent("What's the average order total?", [orders])
    // "What" is a stop word — no spurious customer_name filter.
    expect(intent?.filter).toBeUndefined()
  })

  test('matches a hyphenated table name against a space-separated phrase', () => {
    const intent = parseQueryIntent('Show admin logs', [adminLogs])
    expect(intent?.table).toBe('admin-logs')
  })

  test('resolves the table from the session fallback for a follow-up question', () => {
    const intent = parseQueryIntent('Now filter by high priority', [tickets], 'tickets')
    expect(intent?.table).toBe('tickets')
    expect(intent?.filter).toEqual({ column: 'priority', value: 'high' })
  })

  test('ignores the fallback when the message names its own table', () => {
    const intent = parseQueryIntent('How many open tickets?', [tickets, orders], 'orders')
    expect(intent?.table).toBe('tickets')
  })
})
