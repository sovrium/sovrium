/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LockRuleSchema } from './rules-lock'

const decode = Schema.decodeUnknownSync(LockRuleSchema)

const LOCK = {
  name: 'invoice-frozen-once-validated',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
} as const

describe('LockRuleSchema', () => {
  test('accepts a lock with only a name, a kind and a condition', () => {
    expect(decode(LOCK) as unknown).toEqual(LOCK)
  })

  test('accepts every optional key', () => {
    const lock = {
      ...LOCK,
      fields: ['number', 'amount'],
      blocks: ['update', 'delete'],
      message: "The invoice number can't change after validation.",
      exemptRoles: ['accountant'],
    }
    expect(decode(lock) as unknown).toEqual(lock)
  })

  test('accepts except, and a group condition across a relationship', () => {
    const lock = {
      name: 'lines-frozen-with-invoice',
      kind: 'lock',
      when: {
        logic: 'or',
        conditions: [
          { field: 'invoice.status', operator: 'eq', value: 'validated' },
          { field: 'invoice.status', operator: 'eq', value: 'paid' },
        ],
      },
      except: ['note'],
    }
    expect(decode(lock) as unknown).toEqual(lock)
  })

  test('refuses a lock with no condition', () => {
    expect(() => decode({ name: 'no-when', kind: 'lock' })).toThrow()
  })

  test('refuses an empty fields, except or blocks list', () => {
    expect(() => decode({ ...LOCK, fields: [] })).toThrow()
    expect(() => decode({ ...LOCK, except: [] })).toThrow()
    expect(() => decode({ ...LOCK, blocks: [] })).toThrow()
  })

  test('refuses an operation a lock cannot block', () => {
    expect(() => decode({ ...LOCK, blocks: ['create'] })).toThrow()
  })
})
