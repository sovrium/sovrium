/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpGetActionSchema } from './get'

describe('HttpGetActionSchema', () => {
  const decode = Schema.decodeUnknownSync(HttpGetActionSchema)

  test('accepts minimal valid GET action', () => {
    const result = decode({
      name: 'fetchUsers',
      type: 'http',
      operator: 'get',
      props: { url: 'https://api.example.com/users' },
    })
    expect(result.type).toBe('http')
    expect(result.operator).toBe('get')
    expect(result.props.url).toBe('https://api.example.com/users')
  })

  test('accepts GET action with headers and timeout', () => {
    const result = decode({
      name: 'fetchData',
      type: 'http',
      operator: 'get',
      props: {
        url: 'https://api.example.com',
        headers: { Authorization: 'Bearer {{token}}' },
        timeout: 5000,
        connection: 'my-api',
      },
    })
    expect(result.props.timeout).toBe(5000)
  })

  test('rejects timeout below 1000', () => {
    expect(() =>
      decode({
        name: 'fetch',
        type: 'http',
        operator: 'get',
        props: { url: 'https://example.com', timeout: 500 },
      })
    ).toThrow()
  })

  test('rejects invalid connection name', () => {
    expect(() =>
      decode({
        name: 'fetch',
        type: 'http',
        operator: 'get',
        props: { url: 'https://example.com', connection: 'Invalid Name' },
      })
    ).toThrow()
  })
})
