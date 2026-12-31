/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_STORED_TRIGGER_BODY_BYTES,
  boundStoredTriggerBody,
  holdsStartingData,
  withBodyNotKept,
} from './stored-trigger-body-service'

describe('whether a row holds what started its run', () => {
  test('it does not when it holds nothing, or the size of the body alone', () => {
    const large = { body: 'x'.repeat(MAX_STORED_TRIGGER_BODY_BYTES) }
    for (const stored of [null, undefined, boundStoredTriggerBody(large), withBodyNotKept({})]) {
      expect(holdsStartingData(stored)).toBe(false)
    }
  })

  test('it does otherwise, a request without a body included', () => {
    for (const stored of [{ method: 'GET' }, { body: null }, { body: { a: 'b' } }, 'text']) {
      expect(holdsStartingData(stored)).toBe(true)
    }
  })

  test('a body taken off its row leaves the rest, and says it is gone', () => {
    expect(withBodyNotKept({ method: 'POST', body: { a: 'b' } })).toEqual({
      method: 'POST',
      body: { truncated: true },
    } as never)
    expect(withBodyNotKept(null)).toBeNull()
  })
})

describe('boundStoredTriggerBody', () => {
  test('keeps a body within the bound as it was', () => {
    const data = { method: 'POST', body: { orderId: 'A-1' } }
    expect(boundStoredTriggerBody(data)).toBe(data)
  })

  test('keeps trigger data with no body as it was', () => {
    const data = { method: 'GET', query: { page: '2' } }
    expect(boundStoredTriggerBody(data)).toBe(data)
    expect(boundStoredTriggerBody(undefined)).toBeUndefined()
  })

  test('replaces a body past the bound by a marker naming its size', () => {
    const body = { note: 'x'.repeat(MAX_STORED_TRIGGER_BODY_BYTES) }
    const bounded: unknown = boundStoredTriggerBody({ method: 'POST', path: '/hook', body })
    expect(bounded).toEqual({
      method: 'POST',
      path: '/hook',
      body: { truncated: true, bytes: JSON.stringify(body).length },
    })
  })

  test('counts bytes, not characters', () => {
    const body = 'é'.repeat(MAX_STORED_TRIGGER_BODY_BYTES / 2)
    const bounded: { readonly body: unknown } = boundStoredTriggerBody({ body })
    expect(bounded.body).toEqual({
      truncated: true,
      bytes: MAX_STORED_TRIGGER_BODY_BYTES + 2,
    })
  })
})
