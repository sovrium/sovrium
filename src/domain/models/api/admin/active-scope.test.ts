/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  setActiveScopeRequestSchema,
  activeScopeSetResponseSchema,
  activeScopeGetResponseSchema,
} from './active-scope'

describe('setActiveScopeRequestSchema', () => {
  test('parses a request with a recordId', () => {
    const request = decodeOrThrow(setActiveScopeRequestSchema)({ recordId: 'rec_1' })
    expect(request.recordId).toBe('rec_1')
  })

  test('rejects a missing recordId', () => {
    expect(() => decodeOrThrow(setActiveScopeRequestSchema)({})).toThrow()
  })

  test('rejects a non-string recordId', () => {
    expect(() => decodeOrThrow(setActiveScopeRequestSchema)({ recordId: 42 })).toThrow()
  })
})

describe('activeScopeSetResponseSchema', () => {
  test('parses a set response', () => {
    const response = decodeOrThrow(activeScopeSetResponseSchema)({
      tableSlug: 'projects',
      recordId: 'rec_1',
    })
    expect(response.tableSlug).toBe('projects')
    expect(response.recordId).toBe('rec_1')
  })

  test('rejects a null recordId', () => {
    expect(() =>
      decodeOrThrow(activeScopeSetResponseSchema)({ tableSlug: 'projects', recordId: null })
    ).toThrow()
  })

  test('rejects a missing tableSlug', () => {
    expect(() => decodeOrThrow(activeScopeSetResponseSchema)({ recordId: 'rec_1' })).toThrow()
  })
})

describe('activeScopeGetResponseSchema', () => {
  test('parses a response with a set scope', () => {
    const response = decodeOrThrow(activeScopeGetResponseSchema)({
      tableSlug: 'projects',
      recordId: 'rec_1',
    })
    expect(response.recordId).toBe('rec_1')
  })

  test('accepts a null recordId when the scope is unset', () => {
    const response = decodeOrThrow(activeScopeGetResponseSchema)({
      tableSlug: 'projects',
      recordId: null,
    })
    expect(response.recordId).toBeNull()
  })

  test('rejects a missing recordId field', () => {
    expect(() => decodeOrThrow(activeScopeGetResponseSchema)({ tableSlug: 'projects' })).toThrow()
  })
})
