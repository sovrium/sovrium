/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { endpointSucceeded } from './hook-context'

describe('endpointSucceeded', () => {
  test('a refusal stored as an APIError is not a success', () => {
    expect(endpointSucceeded(new APIError('BAD_REQUEST', { message: 'too short' }))).toBe(false)
    expect(endpointSucceeded(new APIError('NOT_FOUND', { message: 'no such user' }))).toBe(false)
  })

  test('a non-2xx Response is not a success', () => {
    expect(endpointSucceeded(new Response('nope', { status: 400 }))).toBe(false)
    expect(endpointSucceeded(new Response('gone', { status: 404 }))).toBe(false)
    expect(endpointSucceeded(new Response('boom', { status: 500 }))).toBe(false)
  })

  test('a 200 Response is a success', () => {
    expect(endpointSucceeded(new Response('{}', { status: 200 }))).toBe(true)
  })

  test('a plain returned body is a success', () => {
    expect(endpointSucceeded({ status: true })).toBe(true)
    expect(endpointSucceeded({ user: { id: 'u1' } })).toBe(true)
  })

  test('nothing returned is not a success', () => {
    expect(endpointSucceeded(undefined)).toBe(false)
    expect(endpointSucceeded(null)).toBe(false)
  })
})
