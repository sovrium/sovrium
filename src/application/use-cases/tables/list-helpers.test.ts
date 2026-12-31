/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { PROCESS_CHUNK_ROWS, processRecords, processRecordsInChunks } from './list-helpers'
import { asReaderRow } from './rows-as-reader-reads'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

const app = {
  name: 'newsletter',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'body', type: 'rich-text' },
      ],
    },
  ],
} as unknown as App

const rows = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    title: `Article ${index + 1}`,
    created_at: '2026-11-01T09:00:00.000Z',
    updated_at: '2026-11-01T09:00:00.000Z',
    body: `<p>Issue ${index + 1}</p><script>track()</script>`,
  }))

const reading = {
  app,
  tableName: 'articles',
  reader: { session: { userId: 'u1' } as UserSession, role: 'admin', groups: [] },
}

const config = (records: readonly Record<string, unknown>[]) => ({
  rows: records.map((record) => asReaderRow(reading, record)),
  app,
  tableName: 'articles',
  userRole: 'admin',
  userGroups: [],
})

describe('processRecordsInChunks', () => {
  test('gives every row exactly as processing them all at once does', async () => {
    const records = rows(PROCESS_CHUNK_ROWS * 2 + 7)
    const chunked = await Effect.runPromise(processRecordsInChunks(config(records)))
    expect(chunked).toEqual(processRecords(config(records)))
    expect(chunked[0]?.fields['body']).toBe('<p>Issue 1</p>')
  })

  test('gives the event loop a turn between two chunks', async () => {
    const records = rows(PROCESS_CHUNK_ROWS * 5)
    const loop = { turns: 0, done: false }
    const tick = (): void => {
      if (loop.done) return
      loop.turns += 1
      setImmediate(tick)
    }
    setImmediate(tick)
    await Effect.runPromise(processRecordsInChunks(config(records)))
    loop.done = true
    // Five chunks: a request waiting on the server is served at each of the four yields.
    expect(loop.turns).toBeGreaterThanOrEqual(4)
  })

  test('reads no row from an empty list', async () => {
    expect(await Effect.runPromise(processRecordsInChunks(config([])))).toEqual([])
  })
})

describe('processRecords — a control conditioned on a checkbox', () => {
  const letters = {
    name: 'letters',
    tables: [
      {
        id: 1,
        name: 'letters',
        fields: [
          { id: 1, name: 'approved', type: 'checkbox' },
          { id: 2, name: 'printed', type: 'checkbox' },
          {
            id: 3,
            name: 'print',
            type: 'button',
            label: 'Print',
            action: 'automation',
            automation: 'print-letter',
            visibleWhen: { field: 'approved', eq: true },
            disabledWhen: { field: 'printed', eq: true },
          },
        ],
      },
    ],
  } as unknown as App
  const verdictOf = (approved: unknown, printed: unknown) => {
    const row = { id: 1, approved, printed }
    const [read] = processRecords({
      rows: [asReaderRow({ ...reading, app: letters, tableName: 'letters' }, row)],
      ...{ app: letters, tableName: 'letters', userRole: 'admin', userGroups: [] },
    }) as readonly { readonly _hidden?: unknown; readonly _disabled?: unknown }[]
    return { hidden: read?._hidden, disabled: read?._disabled }
  }

  test('reads a box stored as 1 or 0 as one stored as true or false', () => {
    expect(verdictOf(1, 0)).toEqual({ hidden: [], disabled: undefined })
    expect(verdictOf(1, 1)).toEqual({ hidden: [], disabled: ['field:print'] })
    expect(verdictOf(0, 0)).toEqual({ hidden: ['field:print'], disabled: undefined })
    expect(verdictOf(1, 1)).toEqual(verdictOf(true, true))
    expect(verdictOf(0, 0)).toEqual(verdictOf(false, false))
  })
})
