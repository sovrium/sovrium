/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { resourceSchema } from './resource'

describe('resourceSchema', () => {
  test('accepts a fully-populated resource with a human-friendly name', () => {
    const input = {
      type: 'table.record',
      id: '42',
      name: 'contacts/42',
    }
    const result = decodeOrThrow(resourceSchema)(input)
    expect(result.type).toBe('table.record')
    expect(result.id).toBe('42')
    expect(result.name).toBe('contacts/42')
  })

  test('accepts a resource without a name (name is optional)', () => {
    const input = { type: 'automation.run', id: 'run_01HK3XTZQYV0123456789ABCD' }
    const result = decodeOrThrow(resourceSchema)(input)
    expect(result.type).toBe('automation.run')
    expect(result.id).toBe('run_01HK3XTZQYV0123456789ABCD')
    expect(result.name).toBeUndefined()
  })

  test('accepts an arbitrary namespaced type (open string by design)', () => {
    const result = decodeOrThrow(resourceSchema)({
      type: 'webhook.delivery.attempt',
      id: 'whk_01HK',
    })
    expect(result.type).toBe('webhook.delivery.attempt')
  })

  test('rejects a numeric id (id must be a string)', () => {
    expect(() => decodeOrThrow(resourceSchema)({ type: 'table.record', id: 42 })).toThrow()
  })

  test('rejects when type is missing', () => {
    expect(() => decodeOrThrow(resourceSchema)({ id: '42' })).toThrow()
  })
})
