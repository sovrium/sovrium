/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpPutActionSchema } from './put'

describe('HttpPutActionSchema', () => {
  const decode = Schema.decodeUnknownSync(HttpPutActionSchema)

  test('accepts valid PUT action with body', () => {
    const result = decode({
      name: 'replaceUser',
      type: 'http',
      operator: 'put',
      props: {
        url: 'https://api.example.com/users/{{userId}}',
        body: { name: 'Alice', email: 'alice@example.com' },
        contentType: 'json',
      },
    })
    expect(result.operator).toBe('put')
    expect(result.props.contentType).toBe('json')
  })

  test('accepts PUT without body', () => {
    const result = decode({
      name: 'putResource',
      type: 'http',
      operator: 'put',
      props: { url: 'https://example.com/resource' },
    })
    expect(result.props.body).toBeUndefined()
  })

  test('rejects the removed expectedStatus option', () => {
    expect(() =>
      Schema.decodeUnknownSync(HttpPutActionSchema, { onExcessProperty: 'error' })({
        name: 'put',
        type: 'http',
        operator: 'put',
        props: { url: 'https://example.com', expectedStatus: [200] },
      })
    ).toThrow()
  })
})
