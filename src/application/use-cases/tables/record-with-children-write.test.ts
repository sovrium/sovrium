/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors'
import { ChildRecordWriteError, writeChildRow } from './record-with-children-write'

const group = { table: 'checklist_items', field: 'checklist' }

describe('writeChildRow', () => {
  test('writes the child pointed at the record through its group field', async () => {
    const seen: Record<string, unknown>[] = []
    await Effect.runPromise(
      writeChildRow(
        (_table, fields) => Effect.sync(() => void seen.push({ ...fields })),
        group,
        { label: 'Book the venue', position: 1 },
        42
      )
    )
    expect(seen).toEqual([{ label: 'Book the venue', position: 1, checklist: 42 }])
  })

  test('a refused child carries the row as written, the link to the record included', async () => {
    const clash = new DatabaseError('duplicate key value violates unique constraint')
    const failure = await Effect.runPromise(
      Effect.flip(
        writeChildRow(() => Effect.fail(clash), group, { label: 'Second', position: 1 }, 42)
      )
    )
    expect(failure).toBeInstanceOf(ChildRecordWriteError)
    expect(failure.cause).toBe(clash)
    expect(failure.table).toBe('checklist_items')
    expect(failure.fields).toEqual({ label: 'Second', position: 1, checklist: 42 })
  })
})
