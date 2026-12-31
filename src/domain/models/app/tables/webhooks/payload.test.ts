/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { WebhookPayloadSchema, customizeWebhookData } from './payload'

describe('WebhookPayloadSchema', () => {
  const decode = Schema.decodeUnknownSync(WebhookPayloadSchema)

  test('accepts empty config (all fields optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('accepts includeFields', () => {
    const result = decode({ includeFields: ['name', 'email'] })
    expect(result.includeFields).toEqual(['name', 'email'])
  })

  test('accepts excludeFields', () => {
    const result = decode({ excludeFields: ['internal-notes'] })
    expect(result.excludeFields).toEqual(['internal-notes'])
  })

  test('accepts boolean flags', () => {
    const result = decode({
      includePreviousValues: true,
      includeMetadata: true,
    })
    expect(result.includePreviousValues).toBe(true)
    expect(result.includeMetadata).toBe(true)
  })

  test('rejects both includeFields and excludeFields', () => {
    expect(() =>
      decode({
        includeFields: ['name'],
        excludeFields: ['notes'],
      })
    ).toThrow()
  })
})

describe('customizeWebhookData', () => {
  const record = {
    id: 7,
    customer: 'Acme Corp',
    total: 1500,
    status: 'pending',
    internal_notes: 'Secret',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  }

  test('default payload includes all column values but no metadata or previous values', () => {
    const result = customizeWebhookData({ record, payload: undefined, event: 'create' })
    expect(result.record.customer).toBe('Acme Corp')
    expect(result.record.total).toBe(1500)
    expect(result.record.id).toBe(7)
    expect(result.record.createdAt).toBeUndefined()
    expect(result.record.updatedAt).toBeUndefined()
    expect(result.previousValues).toBeUndefined()
    expect(result.changedFields).toBeUndefined()
  })

  test('includeFields limits payload to listed fields plus id', () => {
    const result = customizeWebhookData({
      record,
      payload: { includeFields: ['customer', 'status'] },
      event: 'create',
    })
    expect(result.record.customer).toBe('Acme Corp')
    expect(result.record.status).toBe('pending')
    expect(result.record.id).toBe(7)
    expect(result.record.total).toBeUndefined()
    expect(result.record.internal_notes).toBeUndefined()
  })

  test('includeFields keeps id even when id is not listed', () => {
    const result = customizeWebhookData({
      record,
      payload: { includeFields: ['customer'] },
      event: 'create',
    })
    expect(result.record.id).toBe(7)
    expect(result.record.customer).toBe('Acme Corp')
    expect(result.record.total).toBeUndefined()
  })

  test('excludeFields drops listed fields, keeps the rest', () => {
    const result = customizeWebhookData({
      record,
      payload: { excludeFields: ['internal_notes'] },
      event: 'create',
    })
    expect(result.record.customer).toBe('Acme Corp')
    expect(result.record.total).toBe(1500)
    expect(result.record.internal_notes).toBeUndefined()
  })

  test('excludeFields never drops id even when id is listed', () => {
    const result = customizeWebhookData({
      record,
      payload: { excludeFields: ['id', 'total'] },
      event: 'create',
    })
    expect(result.record.id).toBe(7)
    expect(result.record.total).toBeUndefined()
  })

  test('includeMetadata surfaces createdAt and updatedAt', () => {
    const result = customizeWebhookData({
      record,
      payload: { includeMetadata: true },
      event: 'create',
    })
    expect(result.record.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(result.record.updatedAt).toBe('2026-01-02T00:00:00.000Z')
  })

  test('includePreviousValues emits only changed fields on update', () => {
    const result = customizeWebhookData({
      record: { id: 1, status: 'shipped', total: 500, customer: 'Acme' },
      payload: { includePreviousValues: true },
      event: 'update',
      previousRecord: { id: 1, status: 'pending', total: 500, customer: 'Acme' },
    })
    expect(result.previousValues?.['status']).toBe('pending')
    expect(result.previousValues?.['total']).toBeUndefined()
    expect(result.previousValues?.['customer']).toBeUndefined()
    expect(result.changedFields).toEqual(['status'])
  })

  test('changedFields lists every modified column', () => {
    const result = customizeWebhookData({
      record: { id: 1, status: 'shipped', total: 150 },
      payload: { includePreviousValues: true },
      event: 'update',
      previousRecord: { id: 1, status: 'pending', total: 100 },
    })
    expect(result.changedFields).toContain('status')
    expect(result.changedFields).toContain('total')
    expect(result.changedFields).toHaveLength(2)
  })

  test('includePreviousValues is ignored on create events', () => {
    const result = customizeWebhookData({
      record,
      payload: { includePreviousValues: true },
      event: 'create',
      previousRecord: { id: 7, customer: 'Old' },
    })
    expect(result.previousValues).toBeUndefined()
    expect(result.changedFields).toBeUndefined()
  })

  test('previousValues omitted when previousRecord is absent', () => {
    const result = customizeWebhookData({
      record,
      payload: { includePreviousValues: true },
      event: 'update',
    })
    expect(result.previousValues).toBeUndefined()
  })
})
