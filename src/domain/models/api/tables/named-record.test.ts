/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { namedRecordSchema } from './named-record'
import { getViewRecordsResponseSchema, listRecordsResponseSchema } from './tables'

const read = (body: Readonly<Record<string, unknown>>) =>
  decodeOrThrow(listRecordsResponseSchema)({ records: [], ...body })

describe('namedRecordSchema', () => {
  test('takes an id as text and the name as the caller reads it', () => {
    const record = { id: '26', name: 'Nordic Timber' }
    expect(decodeOrThrow(namedRecordSchema)(record)).toEqual(record)
    expect(decodeSafe(namedRecordSchema)({ id: 26, name: 'Nordic Timber' }).success).toBe(false)
    expect(decodeSafe(namedRecordSchema)({ id: '26' }).success).toBe(false)
  })
})

describe('the named key of a records list', () => {
  test('is the record, null when none has the name, or absent when it was not asked', () => {
    const named = { id: '26', name: 'Nordic Timber' }
    expect(read({ named }).named).toEqual(named)
    expect(read({ named: null }).named).toBeNull()
    expect(read({})).not.toHaveProperty('named')
  })

  test("is the records list's alone: a view's answer has none", () => {
    expect(Object.keys(listRecordsResponseSchema.fields)).toContain('named')
    expect(Object.keys(getViewRecordsResponseSchema.fields)).not.toContain('named')
  })
})
