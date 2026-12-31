/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { recordSchema } from '@/domain/models/api/tables/tables'
import { disabledControlsSchema, recordLocksSchema, writeOnlyPresenceSchema } from './record-blocks'

describe('recordLocksSchema', () => {
  test('accepts the locked fields, the delete lock, the next values and the reasons', () => {
    const locks = {
      fields: ['number', 'amount'],
      delete: true as const,
      next: { status: ['paid', 'draft'] },
      reasons: { number: "The invoice number can't change after validation." },
    }
    expect(decodeOrThrow(recordLocksSchema)(locks)).toEqual(locks)
  })

  test('accepts every field locked at once', () => {
    expect(decodeOrThrow(recordLocksSchema)({ fields: '*' })).toEqual({ fields: '*' })
  })

  test('refuses a block that names no fields', () => {
    expect(() => decodeOrThrow(recordLocksSchema)({ delete: true })).toThrow()
    expect(() => decodeOrThrow(recordLocksSchema)({ fields: 'all' })).toThrow()
  })
})

describe('recordSchema blocks', () => {
  const record = {
    id: '7',
    fields: { number: 'INV-007', status: 'validated' },
    createdAt: '2026-10-28T09:00:00.000Z',
    updatedAt: '2026-10-28T09:00:00.000Z',
  }

  test('keeps the _locks block on the wire', () => {
    const locked = { ...record, _locks: { fields: ['number'], next: { status: ['paid'] } } }
    expect(decodeOrThrow(recordSchema)(locked)._locks).toEqual(locked._locks)
  })

  test('keeps a waiting proposal in the _aiCompute block', () => {
    const proposed = {
      ...record,
      _aiCompute: {
        summary: { status: 'proposed', proposal: 'A short summary the model proposed.' },
        topic: { status: 'proposed' },
      },
    }
    expect(decodeOrThrow(recordSchema)(proposed)._aiCompute).toEqual(proposed._aiCompute)
  })

  test('keeps the write-only and disabled blocks it carried before', () => {
    expect(decodeOrThrow(writeOnlyPresenceSchema)({ api_key: true })).toEqual({ api_key: true })
    expect(decodeOrThrow(disabledControlsSchema)(['field:approve'])).toEqual(['field:approve'])
  })
})
