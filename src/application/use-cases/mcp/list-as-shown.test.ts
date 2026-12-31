/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { listAsShown } from './list-as-shown'
import type { McpInternalListQuery } from '@/application/ports/repositories/mcp/mcp-internals-repository'

type Row = Readonly<Record<string, unknown>>

/** Five calls with the same error: the odd ones show it masked. */
const STORED: readonly Row[] = [1, 2, 3, 4, 5].map((id) => ({
  id: String(id),
  status: 'failed',
  error: 'boom',
  input: '{"a": 1}',
}))
const isMasked = (row: Row) => Number(row['id']) % 2 === 1

const queryOf = (where: Row, over: Partial<McpInternalListQuery> = {}): McpInternalListQuery => ({
  limit: 50,
  timeColumn: undefined,
  since: undefined,
  after: undefined,
  where: Object.entries(where).map(([column, value]) => ({
    column,
    kind: 'text',
    value: value as string,
  })),
  ...over,
})

const idsOf = (query: McpInternalListQuery, reads: number[] = []) =>
  Effect.runSync(
    listAsShown(query, {
      read: ({ after, limit }) =>
        Effect.sync(() => {
          reads.splice(reads.length, 0, limit)
          const from = after === undefined ? 0 : STORED.findIndex((row) => row['id'] === after) + 1
          return STORED.slice(from, from + limit)
        }),
      show: (rows) =>
        Effect.succeed(
          rows.map((row) => ({
            ...row,
            input: '{"a":1}',
            ...(isMasked(row) ? { error: '***' } : {}),
          }))
        ),
    })
  ).map((row) => row['id'])

describe('listAsShown', () => {
  test('leaves out a row whose filtered cell is shown otherwise than it is stored', () => {
    expect(idsOf(queryOf({ error: 'boom' }))).toEqual(['2', '4'])
  })

  test('fills the page from the rows that follow, so a full page is not the end', () => {
    expect(idsOf(queryOf({ error: 'boom' }, { limit: 1 }))).toEqual(['2'])
    expect(idsOf(queryOf({ error: 'boom' }, { limit: 1, after: '2' }))).toEqual(['4'])
    expect(idsOf(queryOf({ error: 'boom' }, { limit: 1, after: '4' }))).toEqual([])
  })

  test('keeps the rows whose other cells are masked, and JSON spelled otherwise', () => {
    expect(idsOf(queryOf({ status: 'failed' }))).toHaveLength(5)
    expect(idsOf(queryOf({ input: '{"a": 1}' }))).toHaveLength(5)
  })

  test('reads once when nothing is left out', () => {
    const reads: number[] = []
    expect(idsOf(queryOf({}, { limit: 2 }), reads)).toEqual(['1', '2'])
    expect(idsOf(queryOf({ status: 'failed' }, { limit: 2 }), reads)).toEqual(['1', '2'])
    expect(reads).toEqual([2, 2])
  })
})
