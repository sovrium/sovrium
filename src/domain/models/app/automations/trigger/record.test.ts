/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordTriggerSchema } from './record'

describe('RecordTriggerSchema', () => {
  test('should accept valid record trigger', () => {
    const input = { type: 'record', table: 'users', events: ['create'] }
    const result = Schema.decodeUnknownSync(RecordTriggerSchema)(input)
    expect(result.type).toBe('record')
    expect(result.table).toBe('users')
    expect(result.events).toEqual(['create'])
  })

  test('should accept multiple events', () => {
    const input = { type: 'record', table: 'orders', events: ['create', 'update', 'delete'] }
    const result = Schema.decodeUnknownSync(RecordTriggerSchema)(input)
    expect(result.events).toHaveLength(3)
  })

  test('should accept the restore event', () => {
    const input = { type: 'record', table: 'leads', events: ['restore'] }
    const result = Schema.decodeUnknownSync(RecordTriggerSchema)(input)
    expect(result.events).toEqual(['restore'])
  })

  test('should accept with watchFields', () => {
    const input = {
      type: 'record',
      table: 'users',
      events: ['update'],
      watchFields: ['status', 'role'],
    }
    const result = Schema.decodeUnknownSync(RecordTriggerSchema)(input)
    expect(result.watchFields).toEqual(['status', 'role'])
  })

  test('should accept with condition', () => {
    const input = {
      type: 'record',
      table: 'orders',
      events: ['create'],
      condition: {
        conditions: [{ field: '{{trigger.data.status}}', operator: 'equals', value: 'active' }],
      },
    }
    const result = Schema.decodeUnknownSync(RecordTriggerSchema)(input)
    expect(result.condition).toBeDefined()
  })

  test('should reject empty events array', () => {
    const input = { type: 'record', table: 'users', events: [] }
    expect(() => Schema.decodeUnknownSync(RecordTriggerSchema)(input)).toThrow()
  })

  test('should reject empty table name', () => {
    const input = { type: 'record', table: '', events: ['create'] }
    expect(() => Schema.decodeUnknownSync(RecordTriggerSchema)(input)).toThrow()
  })

  test('should reject invalid event name', () => {
    const input = { type: 'record', table: 'users', events: ['upsert'] }
    expect(() => Schema.decodeUnknownSync(RecordTriggerSchema)(input)).toThrow()
  })
})

const enteringTrigger = (fields: Readonly<Record<string, unknown>>) =>
  Schema.decodeUnknownResult(RecordTriggerSchema)({ type: 'record', table: 'orders', ...fields })

describe('RecordTriggerSchema entering a view', () => {
  test('accepts the enter event naming a view', () => {
    expect(enteringTrigger({ events: ['enter'], view: 'approved-orders' })._tag).toBe('Success')
    expect(enteringTrigger({ events: ['create', 'enter'], view: 3 })._tag).toBe('Success')
  })

  test('refuses enter without a view', () => {
    const result = enteringTrigger({ events: ['enter'] })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain('"view"')
  })

  test('refuses a view no enter event reads', () => {
    const result = enteringTrigger({ events: ['update'], view: 'approved-orders' })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain('"enter"')
  })
})
