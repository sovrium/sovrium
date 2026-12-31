/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { judgedAsOneWrite } from './write-as-one'
import type { App } from '@/domain/models/app'

const billing = {
  name: 'billing',
  tables: [
    { id: 1, name: 'invoices', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
    {
      id: 2,
      name: 'lines',
      fields: [
        {
          id: 1,
          name: 'invoice',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'many-to-one',
        },
      ],
      rules: [
        {
          name: 'draft-only',
          kind: 'validate',
          require: { field: 'invoice.status', operator: 'eq', value: 'draft' },
          message: 'Not a draft.',
        },
      ],
    },
  ],
} as unknown as App

/** How many units a write of `tableName` opened. */
const unitsOpenedFor = async (tableName: string): Promise<number> => {
  let opened = 0
  const unit = RecordWriteUnit.of({
    inOneTransaction: (_author, body) =>
      Effect.suspend(() => {
        opened += 1
        return body
      }),
  })
  const answer = await Effect.runPromise(
    Effect.succeed('stored').pipe(
      judgedAsOneWrite(billing, tableName, 'user-lena'),
      Effect.provideService(RecordWriteUnit, unit)
    )
  )
  expect(answer).toBe('stored')
  return opened
}

describe('judgedAsOneWrite', () => {
  test('a table whose rules read a parent is judged and written in one unit', async () => {
    expect(await unitsOpenedFor('lines')).toBe(1)
  })

  test('any other table keeps the transaction its write opens', async () => {
    expect(await unitsOpenedFor('invoices')).toBe(0)
  })
})
